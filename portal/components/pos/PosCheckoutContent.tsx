'use client';

import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import Link from 'next/link';
import type { Stripe, Appearance } from '@stripe/stripe-js';
import {
  ShoppingBag,
  Plus,
  Minus,
  Trash2,
  Search,
  CreditCard,
  UserCheck,
  User,
  Tag,
  CheckCircle2,
  AlertCircle,
  Package,
  Edit2,
  Receipt,
  X,
} from 'lucide-react';
import { brand, fonts, withAlpha } from '@/lib/ownerBrandTokens';
import { PageHeader, OCard, OButton, Chip, OOverlay, FlashToast } from '@/components/owner/ui';
import {
  PRODUCT_CATEGORIES,
  PRODUCT_CATEGORY_LABELS,
  calculatePosTotals,
  formatUsd,
  type ProductCategory,
} from '@/lib/pos/calculations';
import type { SaleSummary } from '@/lib/pos/sale';
import dynamic from 'next/dynamic';
const PosStripeCardForm = dynamic(()=>import('@/components/pos/PosStripeCardForm').then(m=>m.PosStripeCardForm), {ssr:false,loading:()=> <p role="status">Loading…</p>});

// ── Types ─────────────────────────────────────────────────────────────────────

type PosProduct = {
  id: string;
  name: string;
  description: string | null;
  sku: string | null;
  category: string;
  image_url: string | null;
  points_cost: number | null;
  dollar_price_cents: number | null;
  is_redeemable: boolean;
  is_purchasable: boolean;
  inventory_count: number | null;
  is_active: boolean;
  pack_session_type_id: string | null;
  pack_sessions: number | null;
};

type PosLocation = {
  id: string;
  name: string;
  email: string | null;
  stripe_account_id: string | null;
  stripe_onboarding_status: string | null;
  pos_tax_rate_bps: number;
};

type PosFamily = {
  id: string;
  parentName: string;
  email: string | null;
  phone: string | null;
  primaryLocationId: string | null;
  hasSavedCard: boolean;
  cardBrand: string | null;
  cardLast4: string | null;
  kidNames: string[];
  kids: Array<{ id: string; name: string }>;
};

type PosOrderHistoryRow = {
  id: string;
  customer_type: 'family' | 'walk_in';
  customer_name: string | null;
  customer_email: string | null;
  payment_mode: 'saved_card' | 'new_card' | 'cash' | 'link' | 'split';
  subtotal_cents: number;
  discount_cents: number;
  tax_cents: number;
  total_cents: number;
  promo_code: string | null;
  card_brand: string | null;
  card_last4: string | null;
  status: string;
  receipt_email: string | null;
  receipt_sent_at: string | null;
  paid_at: string | null;
  created_at: string;
  receipt_error: string | null;
  fulfillment_error: string | null;
  pos_order_payments?: Array<{ method: string; amount_cents: number; status: string; checkout_url: string | null }>;
  pos_order_items?: Array<{
    id: string;
    name: string;
    quantity: number;
    unit_price_cents: number;
    line_total_cents: number;
    item_type: string;
    category: string;
  }>;
};

type CartItem = {
  key: string;
  itemType: 'catalog' | 'custom';
  productId?: string;
  name: string;
  sku?: string | null;
  category: string;
  unitPriceCents: number;
  quantity: number;
  maxStock: number | null;
  /** A session pack: needs a family and athlete, and adds session credits. */
  isPack?: boolean;
};

type AppliedPromo = {
  id: string;
  code: string;
  discountType: 'percent' | 'fixed';
  discountValue: number;
};

type CompletedReceipt = {
  orderId: string;
  paymentIntentId: string;
  customerName: string;
  items: Array<{ name: string; quantity: number; lineTotalCents: number }>;
  subtotalCents: number;
  discountCents: number;
  taxCents: number;
  totalCents: number;
  cardBrand: string | null;
  cardLast4: string | null;
  receiptSent: boolean;
  receiptEmail: string | null;
  problems: string[];
};

type ProductFormState = {
  name: string;
  sku: string;
  category: ProductCategory;
  description: string;
  dollarPrice: string;
  pointsCost: string;
  isPurchasable: boolean;
  isRedeemable: boolean;
  inventory: string;
  isActive: boolean;
  packSessionTypeId: string;
  packSessions: string;
};

const EMPTY_PRODUCT_FORM: ProductFormState = {
  name: '',
  sku: '',
  category: 'apparel',
  description: '',
  dollarPrice: '',
  pointsCost: '',
  isPurchasable: true,
  isRedeemable: false,
  inventory: '',
  isActive: true,
  packSessionTypeId: '',
  packSessions: '',
};

const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: '9px 12px',
  border: `1px solid ${brand.border}`,
  borderRadius: 7,
  fontSize: 13,
  color: brand.text,
  background: brand.surface,
  fontFamily: fonts.body,
  outline: 'none',
  boxSizing: 'border-box',
};

const labelStyle: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 700,
  color: brand.textMuted,
  letterSpacing: 0.5,
  textTransform: 'uppercase',
  marginBottom: 5,
  display: 'block',
};

const STRIPE_APPEARANCE: Appearance = {
  theme: 'night',
  variables: {
    colorPrimary: '#D4A843',
    colorBackground: '#262422',
    colorText: '#FAF6E8',
    colorDanger: '#E05252',
    borderRadius: '7px',
    fontFamily: 'Inter, system-ui, sans-serif',
  },
};

function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `pos-${crypto.randomUUID()}`;
  }
  return `pos-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

const isPackProduct = (p: PosProduct) => p.category === 'sessions' || p.pack_sessions != null;
const packReady = (p: PosProduct) => Boolean(p.pack_sessions && p.pack_session_type_id);

function paymentLabel(order: PosOrderHistoryRow): string {
  const card = order.card_last4
    ? `${(order.card_brand ?? 'CARD').toUpperCase()} ···· ${order.card_last4}`
    : order.payment_mode === 'saved_card' ? 'Saved Card' : 'Card';
  if (order.payment_mode === 'cash') return 'Cash';
  if (order.payment_mode === 'link') return order.card_last4 ? card : 'Card link';
  if (order.payment_mode === 'split') {
    return (order.pos_order_payments ?? [])
      .filter((part) => part.status !== 'cancelled')
      .map((part) => `${part.method === 'cash' ? 'Cash' : part.method === 'link' ? 'Link' : 'Card'} ${formatUsd(part.amount_cents)}`)
      .join(' + ') || 'Split';
  }
  return card;
}

// ── Main Component ────────────────────────────────────────────────────────────

export function PosCheckoutContent({ role }: { role: 'owner' | 'admin' }) {
  const [tab, setTab] = useState<'pos' | 'catalog' | 'history'>('pos');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Context data
  const [products, setProducts] = useState<PosProduct[]>([]);
  const [locations, setLocations] = useState<PosLocation[]>([]);
  const [families, setFamilies] = useState<PosFamily[]>([]);
  const [recentOrders, setRecentOrders] = useState<PosOrderHistoryRow[]>([]);
  const [stripePublishableKey, setStripePublishableKey] = useState<string | null>(null);

  // Selected location
  const [locationId, setLocationId] = useState<string>('');

  // Catalog search & filter
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');

  // Custom line item form
  const [showCustomItem, setShowCustomItem] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customPrice, setCustomPrice] = useState('');
  const [customQty, setCustomQty] = useState('1');
  const [customCategory, setCustomCategory] = useState<ProductCategory>('drop_in');

  // Cart & promo
  const [cart, setCart] = useState<CartItem[]>([]);
  const [promoInput, setPromoInput] = useState('');
  const [appliedPromo, setAppliedPromo] = useState<AppliedPromo | null>(null);
  const [promoError, setPromoError] = useState<string | null>(null);
  const [promoLoading, setPromoLoading] = useState(false);

  // Customer & payment mode
  const [customerType, setCustomerType] = useState<'family' | 'walk_in'>('family');
  const [familySearch, setFamilySearch] = useState('');
  const [selectedFamilyId, setSelectedFamilyId] = useState<string>('');
  const [walkInName, setWalkInName] = useState('');
  const [paymentMode, setPaymentMode] = useState<'saved_card' | 'new_card'>('saved_card');
  const [sendReceipt, setSendReceipt] = useState(true);
  const [receiptEmail, setReceiptEmail] = useState('');

  // Checkout state
  // One key per sale content, so a retry after any failure is the same sale.
  const saleRef = useRef<{ key: string; content: string } | null>(null);
  const [kidId, setKidId] = useState('');
  const [sessionTypes, setSessionTypes] = useState<Array<{ id: string; name: string }>>([]);
  const [recovering, setRecovering] = useState<string | null>(null);
  const [charging, setCharging] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [pendingIntent, setPendingIntent] = useState<{
    orderId: string;
    clientSecret: string;
    connectedAccountId: string;
    totalCents: number;
  } | null>(null);
  const [stripePromise, setStripePromise] = useState<Promise<Stripe | null> | null>(null);
  const [completedReceipt, setCompletedReceipt] = useState<CompletedReceipt | null>(null);

  // Catalog CRUD modal
  const [editingProduct, setEditingProduct] = useState<PosProduct | 'new' | null>(null);
  const [productForm, setProductForm] = useState<ProductFormState>(EMPTY_PRODUCT_FORM);
  const [savingProduct, setSavingProduct] = useState(false);
  const [productFormError, setProductFormError] = useState<string | null>(null);

  const flash = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  }, []);

  const loadContext = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch('/api/owner/pos/context', { cache: 'no-store' });
      const data = (await res.json()) as {
        products?: PosProduct[];
        locations?: PosLocation[];
        families?: PosFamily[];
        recentOrders?: PosOrderHistoryRow[];
        stripePublishableKey?: string | null;
        sessionTypes?: Array<{ id: string; name: string }>;
        error?: string;
      };
      if (!res.ok) {
        setLoadError(data.error ?? 'Could not load POS data');
        return;
      }
      setProducts(data.products ?? []);
      setLocations(data.locations ?? []);
      setFamilies(data.families ?? []);
      setRecentOrders(data.recentOrders ?? []);
      setStripePublishableKey(data.stripePublishableKey ?? null);
      setSessionTypes(data.sessionTypes ?? []);

      const locs = data.locations ?? [];
      setLocationId((prev) => {
        if (prev && locs.some((l) => l.id === prev)) return prev;
        const firstConnected = locs.find((l) => l.stripe_onboarding_status === 'connected');
        return firstConnected?.id ?? locs[0]?.id ?? '';
      });
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Network error loading POS');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadContext();
  }, [loadContext]);

  const selectedLocation = useMemo(
    () => locations.find((l) => l.id === locationId) ?? null,
    [locations, locationId],
  );
  const locationConnected =
    selectedLocation?.stripe_onboarding_status === 'connected' &&
    Boolean(selectedLocation?.stripe_account_id);

  const selectedFamily = useMemo(
    () => families.find((f) => f.id === selectedFamilyId) ?? null,
    [families, selectedFamilyId],
  );

  const needsAthlete = cart.some((item) => item.isPack);
  const athleteId = selectedFamily?.kids.some((kid) => kid.id === kidId)
    ? kidId
    : selectedFamily?.kids.length === 1 ? selectedFamily.kids[0]!.id : '';

  // Sync receipt email & payment mode when family changes
  useEffect(() => {
    if (customerType === 'family' && selectedFamily) {
      setReceiptEmail(selectedFamily.email ?? '');
      setPaymentMode(selectedFamily.hasSavedCard ? 'saved_card' : 'new_card');
    } else if (customerType === 'walk_in') {
      setPaymentMode('new_card');
    }
  }, [customerType, selectedFamily]);

  // Sellable catalog items for POS grid
  const sellableProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (!p.is_active || !p.is_purchasable || !p.dollar_price_cents) return false;
      if (categoryFilter !== 'all' && p.category !== categoryFilter) return false;
      if (q) {
        const hay = `${p.name} ${p.sku ?? ''} ${p.category} ${p.description ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [products, search, categoryFilter]);

  const filteredFamilies = useMemo(() => {
    const q = familySearch.trim().toLowerCase();
    if (!q) return families.slice(0, 30);
    return families
      .filter((f) => {
        const hay = `${f.parentName} ${f.email ?? ''} ${f.kidNames.join(' ')}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 30);
  }, [families, familySearch]);

  // Live totals calculation
  const totals = useMemo(() => {
    if (cart.length === 0) {
      return { subtotalCents: 0, discountCents: 0, taxableCents: 0, taxRateBps: 0, taxCents: 0, totalCents: 0 };
    }
    return calculatePosTotals(
      cart.map((c) => ({ quantity: c.quantity, unitPriceCents: c.unitPriceCents })),
      appliedPromo
        ? { discountType: appliedPromo.discountType, discountValue: appliedPromo.discountValue }
        : null,
      selectedLocation?.pos_tax_rate_bps ?? 0,
    );
  }, [cart, appliedPromo, selectedLocation]);

  // ── Cart & checkout invalidation ──────────────────────────────────────────

  const invalidatePendingCheckout = useCallback(() => {
    setPendingIntent(null);
    setStripePromise(null);
    setCheckoutError(null);
  }, []);

  const addCatalogToCart = (p: PosProduct) => {
    if (!p.dollar_price_cents) return;
    if (isPackProduct(p) && !packReady(p)) {
      setCheckoutError(`"${p.name}" cannot be sold yet. Edit it in the catalog and set its session type and number of sessions, or change it to Drop-In if it adds no credits.`);
      return;
    }
    if (p.inventory_count !== null && p.inventory_count <= 0) return;
    invalidatePendingCheckout();
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.itemType === 'catalog' && c.productId === p.id);
      if (idx >= 0) {
        const current = prev[idx];
        if (current.maxStock !== null && current.quantity >= current.maxStock) {
          return prev;
        }
        return prev.map((c, i) => (i === idx ? { ...c, quantity: c.quantity + 1 } : c));
      }
      return [
        ...prev,
        {
          key: `cat-${p.id}`,
          itemType: 'catalog',
          productId: p.id,
          name: p.name,
          sku: p.sku,
          category: p.category,
          unitPriceCents: p.dollar_price_cents!,
          quantity: 1,
          maxStock: p.inventory_count,
          isPack: isPackProduct(p),
        },
      ];
    });
  };

  const addCustomLineItem = (e: React.FormEvent) => {
    e.preventDefault();
    const name = customName.trim();
    const dollars = parseFloat(customPrice);
    const qty = parseInt(customQty, 10);
    if (!name || isNaN(dollars) || dollars <= 0 || isNaN(qty) || qty < 1) return;

    const unitPriceCents = Math.round(dollars * 100);
    invalidatePendingCheckout();
    setCart((prev) => [
      ...prev,
      {
        key: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        itemType: 'custom',
        name,
        category: customCategory,
        unitPriceCents,
        quantity: qty,
        maxStock: null,
      },
    ]);
    setCustomName('');
    setCustomPrice('');
    setCustomQty('1');
    setShowCustomItem(false);
  };

  const updateCartQty = (key: string, delta: number) => {
    invalidatePendingCheckout();
    setCart((prev) =>
      prev
        .map((item) => {
          if (item.key !== key) return item;
          const next = item.quantity + delta;
          if (next <= 0) return null;
          if (item.maxStock !== null && next > item.maxStock) return item;
          return { ...item, quantity: next };
        })
        .filter((x): x is CartItem => x !== null),
    );
  };

  const removeCartItem = (key: string) => {
    invalidatePendingCheckout();
    setCart((prev) => prev.filter((item) => item.key !== key));
  };

  const resetSale = () => {
    setCart([]);
    setAppliedPromo(null);
    setPromoInput('');
    setPromoError(null);
    setPendingIntent(null);
    setStripePromise(null);
    setCheckoutError(null);
    setCompletedReceipt(null);
    setSelectedFamilyId('');
    setKidId('');
    setFamilySearch('');
    setWalkInName('');
    setReceiptEmail('');
    saleRef.current = null;
  };

  // ── Promo code validation ─────────────────────────────────────────────────

  const handleApplyPromo = async () => {
    const code = promoInput.trim();
    if (!code) return;
    setPromoLoading(true);
    setPromoError(null);
    try {
      const res = await fetch('/api/owner/pos/validate-promo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, subtotal_cents: totals.subtotalCents }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        id?: string;
        code?: string;
        discount_type?: 'percent' | 'fixed';
        discount_value?: number;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.id || !json.code || !json.discount_type || !json.discount_value) {
        setPromoError(json.error ?? 'Invalid promo code');
        return;
      }
      setAppliedPromo({
        id: json.id,
        code: json.code,
        discountType: json.discount_type,
        discountValue: json.discount_value,
      });
      invalidatePendingCheckout();
    } catch {
      setPromoError('Could not validate promo code');
    } finally {
      setPromoLoading(false);
    }
  };

  // ── Checkout / Charge ─────────────────────────────────────────────────────

  const handleStartCheckout = async () => {
    if (cart.length === 0 || charging) return;
    setCheckoutError(null);

    if (!locationConnected) {
      setCheckoutError('Connect a Stripe account for this location in Payments before taking card sales.');
      return;
    }
    if (customerType === 'family' && !selectedFamilyId) {
      setCheckoutError('Select a family or switch to Walk-in Customer.');
      return;
    }
    if (needsAthlete && customerType !== 'family') {
      setCheckoutError('Session packs need a family and athlete. Choose Existing Family.');
      return;
    }
    if (needsAthlete && !athleteId) {
      setCheckoutError(selectedFamily?.kids.length ? 'Choose which athlete the sessions are for.' : 'This family has no athlete on file. Add one before selling a session pack.');
      return;
    }

    setCharging(true);
    try {
      const content = JSON.stringify([
        locationId, customerType, customerType === 'family' ? selectedFamilyId : walkInName.trim(),
        needsAthlete ? athleteId : '', appliedPromo?.code ?? '',
        cart.map((item) => [item.productId ?? item.name, item.unitPriceCents, item.quantity]),
      ]);
      if (saleRef.current && saleRef.current.content !== content) {
        // Void the earlier attempt first, so it can never be collected as well.
        const res = await fetch('/api/owner/pos/sale', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'abandon', sale_key: saleRef.current.key }),
        });
        const json = (await res.json()) as { sale?: SaleSummary; error?: string };
        if (!res.ok) {
          setCheckoutError(json.error ?? 'Could not check the earlier payment attempt. Nothing new was charged.');
          return;
        }
        saleRef.current = null;
        if (json.sale && json.sale.collected_cents > 0) {
          setCheckoutError(`The earlier attempt collected ${formatUsd(json.sale.collected_cents)}. Check Recent POS Sales before charging again.`);
          loadContext();
          return;
        }
      }
      saleRef.current ??= { key: newIdempotencyKey(), content };
      const payload = {
        location_id: locationId,
        customer_type: customerType,
        family_id: customerType === 'family' ? selectedFamilyId : null,
        customer_name:
          customerType === 'family'
            ? selectedFamily?.parentName ?? null
            : walkInName.trim() || 'Walk-in Customer',
        customer_email:
          customerType === 'family' ? selectedFamily?.email ?? null : receiptEmail.trim() || null,
        receipt_email: sendReceipt && receiptEmail.trim() ? receiptEmail.trim() : null,
        payment_mode: customerType === 'family' ? paymentMode : 'new_card',
        promo_code: appliedPromo?.code ?? null,
        idempotency_key: saleRef.current.key,
        kid_id: needsAthlete ? athleteId : null,
        send_receipt: sendReceipt,
        expected_total_cents: totals.totalCents,
        items: cart.map((item) =>
          item.itemType === 'catalog'
            ? { item_type: 'catalog' as const, product_id: item.productId!, quantity: item.quantity }
            : {
                item_type: 'custom' as const,
                name: item.name,
                unit_price_cents: item.unitPriceCents,
                quantity: item.quantity,
                category: item.category,
              },
        ),
      };

      const res = await fetch('/api/owner/pos/create-intent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        status?: string;
        order_id?: string;
        payment_intent_id?: string;
        client_secret?: string;
        connected_account_id?: string;
        card_brand?: string | null;
        card_last4?: string | null;
        receipt_sent?: boolean;
        subtotal_cents?: number;
        discount_cents?: number;
        tax_cents?: number;
        total_cents?: number;
        error?: string;
        code?: string;
        sale?: SaleSummary;
      };

      if (!res.ok || !json.ok) {
        setCheckoutError(json.error ?? 'Could not initiate payment');
        // Prices or the catalog moved on: reload them before the next try.
        if (json.code === 'sale_changed' || res.status === 404 || res.status === 422) loadContext();
        if (json.code === 'sale_changed') saleRef.current = null;
        return;
      }

      if (json.status === 'succeeded') {
        setCompletedReceipt({
          orderId: json.order_id!,
          paymentIntentId: json.payment_intent_id ?? '',
          customerName:
            customerType === 'family'
              ? selectedFamily?.parentName ?? 'Family'
              : walkInName.trim() || 'Walk-in Customer',
          items: cart.map((c) => ({
            name: c.name,
            quantity: c.quantity,
            lineTotalCents: c.unitPriceCents * c.quantity,
          })),
          subtotalCents: json.subtotal_cents ?? totals.subtotalCents,
          discountCents: json.discount_cents ?? totals.discountCents,
          taxCents: json.tax_cents ?? totals.taxCents,
          totalCents: json.total_cents ?? totals.totalCents,
          cardBrand: json.card_brand ?? selectedFamily?.cardBrand ?? null,
          cardLast4: json.card_last4 ?? selectedFamily?.cardLast4 ?? null,
          receiptSent: Boolean(json.receipt_sent),
          receiptEmail: json.sale?.receipt_email ?? null,
          problems: json.sale?.problems ?? [],
        });
        flash('Sale completed and recorded in Billing & Revenue Reports');
        loadContext();
        return;
      }

      if (json.client_secret && json.order_id) {
        if (!stripePublishableKey) {
          setCheckoutError('Stripe publishable key is not configured for card entry.');
          return;
        }
        const connectedAcct = json.connected_account_id ?? null;
        setStripePromise(
          import('@stripe/stripe-js').then((m) =>
            m.loadStripe(
              stripePublishableKey,
              connectedAcct ? { stripeAccount: connectedAcct } : undefined,
            ),
          ),
        );
        setPendingIntent({
          orderId: json.order_id,
          clientSecret: json.client_secret,
          connectedAccountId: connectedAcct ?? '',
          totalCents: json.total_cents ?? totals.totalCents,
        });
      } else {
        setCheckoutError('Unexpected payment state returned by Stripe.');
      }
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : 'Network error during checkout');
    } finally {
      setCharging(false);
    }
  };

  // ── Catalog CRUD ──────────────────────────────────────────────────────────

  const openNewProduct = () => {
    setProductForm(EMPTY_PRODUCT_FORM);
    setProductFormError(null);
    setEditingProduct('new');
  };

  const openEditProduct = (p: PosProduct) => {
    setProductForm({
      name: p.name,
      sku: p.sku ?? '',
      category: (PRODUCT_CATEGORIES.includes(p.category as ProductCategory)
        ? p.category
        : 'misc') as ProductCategory,
      description: p.description ?? '',
      dollarPrice: p.dollar_price_cents != null ? (p.dollar_price_cents / 100).toFixed(2) : '',
      pointsCost: p.points_cost != null ? String(p.points_cost) : '',
      isPurchasable: p.is_purchasable,
      isRedeemable: p.is_redeemable,
      inventory: p.inventory_count != null ? String(p.inventory_count) : '',
      isActive: p.is_active,
      packSessionTypeId: p.pack_session_type_id ?? '',
      packSessions: p.pack_sessions != null ? String(p.pack_sessions) : '',
    });
    setProductFormError(null);
    setEditingProduct(p);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingProduct) return;
    setProductFormError(null);

    const dollarCents = productForm.isPurchasable
      ? Math.round(parseFloat(productForm.dollarPrice) * 100)
      : null;
    const pointsCost = productForm.isRedeemable
      ? parseInt(productForm.pointsCost, 10)
      : null;
    const inventoryCount =
      productForm.inventory.trim() !== '' ? parseInt(productForm.inventory, 10) : null;

    if (!productForm.name.trim()) {
      setProductFormError('Product name is required.');
      return;
    }
    if (!productForm.isPurchasable && !productForm.isRedeemable) {
      setProductFormError('Enable either Retail Cash/Card Price or Points Redemption.');
      return;
    }
    if (productForm.isPurchasable && (!dollarCents || isNaN(dollarCents) || dollarCents <= 0)) {
      setProductFormError('Enter a valid retail price greater than $0.00.');
      return;
    }
    if (productForm.isRedeemable && (!pointsCost || isNaN(pointsCost) || pointsCost <= 0)) {
      setProductFormError('Enter a valid points cost greater than 0.');
      return;
    }

    setSavingProduct(true);
    try {
      const payload = {
        name: productForm.name.trim(),
        sku: productForm.sku.trim() || null,
        category: productForm.category,
        description: productForm.description.trim() || null,
        dollar_price_cents: dollarCents,
        points_cost: pointsCost,
        is_purchasable: productForm.isPurchasable,
        is_redeemable: productForm.isRedeemable,
        inventory_count: inventoryCount,
        is_active: productForm.isActive,
        pack_session_type_id: productForm.category === 'sessions' ? productForm.packSessionTypeId || null : null,
        pack_sessions: productForm.category === 'sessions' && productForm.packSessions ? parseInt(productForm.packSessions, 10) : null,
      };

      const isNew = editingProduct === 'new';
      const url = isNew
        ? '/api/owner/products'
        : `/api/owner/products/${(editingProduct as PosProduct).id}`;
      const res = await fetch(url, {
        method: isNew ? 'POST' : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as { product?: PosProduct; error?: string };
      if (!res.ok || !json.product) {
        setProductFormError(json.error ?? 'Could not save product');
        return;
      }

      setEditingProduct(null);
      flash(isNew ? `Added "${json.product.name}" to catalog` : `Updated "${json.product.name}"`);
      loadContext();
    } catch {
      setProductFormError('Network error saving product');
    } finally {
      setSavingProduct(false);
    }
  };

  const handleToggleProductActive = async (p: PosProduct) => {
    try {
      const res = await fetch(`/api/owner/products/${p.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_active: !p.is_active }),
      });
      if (res.ok) {
        setProducts((prev) =>
          prev.map((row) => (row.id === p.id ? { ...row, is_active: !p.is_active } : row)),
        );
        flash(`${p.name} ${!p.is_active ? 'activated' : 'deactivated'}`);
      }
    } catch {
      // ignore
    }
  };

  /** Re-check a payment, or redo stock, credits and receipt. Never charges. */
  const recoverSale = async (orderId: string) => {
    setRecovering(orderId);
    try {
      const res = await fetch('/api/owner/pos/sale', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'retry', order_id: orderId }),
      });
      const json = (await res.json()) as { sale?: SaleSummary; error?: string };
      if (!res.ok || !json.sale) {
        flash(json.error ?? 'Could not retry. Nothing was charged.');
        return;
      }
      const sale = json.sale;
      setCompletedReceipt((current) => (current?.orderId === orderId
        ? { ...current, problems: sale.problems, receiptSent: sale.receipt === 'sent' }
        : current));
      flash(sale.problems[0] ?? (sale.status === 'paid' ? 'Sale is complete.' : 'Not paid yet.'));
      loadContext();
    } catch {
      flash('Network error. Nothing was charged.');
    } finally {
      setRecovering(null);
    }
  };

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div>
      <PageHeader
        title="Front-Desk Quick Sale (POS)"
        subtitle="Ring up retail merchandise, drop-ins, and non-membership sales via Stripe Connect"
        actions={
          <div style={{ display: 'flex', gap: 8 }}>
            {role === 'owner' && (
              <Link href="/owner/billing#transaction-history">
                <OButton variant="secondary" icon={Receipt}>Billing Ledger</OButton>
              </Link>
            )}
            <OButton variant="gold" icon={Plus} onClick={openNewProduct}>
              Add Retail Item
            </OButton>
          </div>
        }
      />

      <div style={{ padding: 24 }}>
        {/* Navigation tabs */}
        <div
          className="portal-sticky-tabs portal-sticky-tab-row"
          role="tablist"
          aria-label="POS sections"
          style={{ marginBottom: 20 }}
        >
          {[
            { id: 'pos' as const, label: 'Quick Sale', count: sellableProducts.length },
            { id: 'catalog' as const, label: 'Retail & Misc Catalog', count: products.length },
            { id: 'history' as const, label: 'Recent POS Sales', count: recentOrders.length },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              style={{
                padding: '8px 16px',
                borderRadius: 20,
                fontSize: 12,
                fontWeight: 700,
                background: tab === t.id ? brand.dark : brand.surface,
                color: tab === t.id ? brand.gold : brand.textMuted,
                border: `1px solid ${tab === t.id ? brand.dark : brand.border}`,
                cursor: 'pointer',
                fontFamily: fonts.display,
                letterSpacing: 0.5,
                textTransform: 'uppercase',
              }}
            >
              {t.label} <span style={{ opacity: 0.7, marginLeft: 4 }}>{t.count}</span>
            </button>
          ))}
        </div>

        {loadError && (
          <div
            role="alert"
            style={{
              marginBottom: 16,
              padding: '12px 16px',
              borderRadius: 8,
              background: brand.dangerBg,
              border: `1px solid ${brand.danger}`,
              color: brand.danger,
              fontSize: 13,
              fontWeight: 600,
            }}
          >
            {loadError}
          </div>
        )}

        {/* ── TAB 1: QUICK SALE POS ─────────────────────────────────────── */}
        {tab === 'pos' && (
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.45fr) minmax(340px, 1fr)', gap: 20, alignItems: 'start' }}>
            {/* Left Column: Location + Catalog Grid + Custom Item */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              {/* Location & Stripe status bar */}
              <OCard>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 200 }}>
                    <span style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, textTransform: 'uppercase', letterSpacing: 0.6 }}>
                      Location
                    </span>
                    <select
                      value={locationId}
                      onChange={(e) => {
                        setLocationId(e.target.value);
                        invalidatePendingCheckout();
                      }}
                      style={{ ...inputStyle, width: 'auto', minWidth: 180 }}
                    >
                      {locations.map((loc) => (
                        <option key={loc.id} value={loc.id}>
                          {loc.name}
                          {loc.stripe_onboarding_status === 'connected' ? ' (Stripe Connected)' : ' (Not Connected)'}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    {selectedLocation && (selectedLocation.pos_tax_rate_bps ?? 0) > 0 && (
                      <Chip color="default">
                        Tax {(selectedLocation.pos_tax_rate_bps / 100).toFixed(2)}%
                      </Chip>
                    )}
                    <Chip color={locationConnected ? 'success' : 'danger'}>
                      {locationConnected ? 'STRIPE READY' : 'STRIPE NOT CONNECTED'}
                    </Chip>
                  </div>
                </div>
                {!loading && !locationConnected && (
                  <div style={{ marginTop: 10, fontSize: 12, color: brand.warning, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <AlertCircle size={14} />
                    <span>
                      Card checkout requires a connected Stripe account.{' '}
                      {role === 'owner' && (
                        <Link href="/owner/payments" style={{ color: brand.gold, textDecoration: 'underline' }}>
                          Connect in Payments →
                        </Link>
                      )}
                    </span>
                  </div>
                )}
              </OCard>

              {/* Search, category pills, & custom item button */}
              <OCard>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 12, flexWrap: 'wrap' }}>
                  <div style={{ position: 'relative', flex: 1, minWidth: 200 }}>
                    <Search
                      size={15}
                      color={brand.textMuted}
                      style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)' }}
                    />
                    <input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Search items by name or SKU…"
                      style={{ ...inputStyle, paddingLeft: 32 }}
                    />
                  </div>
                  <OButton
                    variant="secondary"
                    size="sm"
                    icon={Plus}
                    onClick={() => setShowCustomItem((v) => !v)}
                  >
                    Custom Item
                  </OButton>
                </div>

                {/* Custom Line Item quick drawer */}
                {showCustomItem && (
                  <form
                    onSubmit={addCustomLineItem}
                    style={{
                      padding: 14,
                      marginBottom: 14,
                      borderRadius: 8,
                      background: brand.surfaceAlt,
                      border: `1px solid ${brand.border}`,
                      display: 'grid',
                      gridTemplateColumns: '2fr 1fr 70px 1fr auto',
                      gap: 10,
                      alignItems: 'end',
                    }}
                  >
                    <div>
                      <label style={labelStyle}>Description</label>
                      <input
                        required
                        style={inputStyle}
                        value={customName}
                        onChange={(e) => setCustomName(e.target.value)}
                        placeholder="e.g. Drop-in Cage Fee"
                      />
                    </div>
                    <div>
                      <label style={labelStyle}>Price ($)</label>
                      <input
                        required
                        type="number"
                        step="0.01"
                        min="0.50"
                        style={inputStyle}
                        value={customPrice}
                        onChange={(e) => setCustomPrice(e.target.value)}
                        placeholder="25.00"
                      />
                    </div>
                    <div>
                      <label style={labelStyle}>Qty</label>
                      <input
                        required
                        type="number"
                        min="1"
                        max="100"
                        style={inputStyle}
                        value={customQty}
                        onChange={(e) => setCustomQty(e.target.value)}
                      />
                    </div>
                    <div>
                      <label style={labelStyle}>Category</label>
                      <select
                        style={inputStyle}
                        value={customCategory}
                        onChange={(e) => setCustomCategory(e.target.value as ProductCategory)}
                      >
                        {PRODUCT_CATEGORIES.map((cat) => (
                          <option key={cat} value={cat}>
                            {PRODUCT_CATEGORY_LABELS[cat]}
                          </option>
                        ))}
                      </select>
                    </div>
                    <OButton type="submit" variant="gold" size="sm">
                      Add
                    </OButton>
                  </form>
                )}

                {/* Category pills */}
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 14 }}>
                  {['all', ...PRODUCT_CATEGORIES].map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCategoryFilter(cat)}
                      style={{
                        padding: '4px 11px',
                        borderRadius: 16,
                        fontSize: 12,
                        fontWeight: 700,
                        cursor: 'pointer',
                        background: categoryFilter === cat ? brand.goldDeep : brand.surfaceAlt,
                        color: categoryFilter === cat ? brand.white : brand.textMuted,
                        border: `1px solid ${categoryFilter === cat ? brand.goldDeep : brand.border}`,
                      }}
                    >
                      {cat === 'all'
                        ? 'All Items'
                        : PRODUCT_CATEGORY_LABELS[cat as ProductCategory] ?? cat}
                    </button>
                  ))}
                </div>

                {/* Product grid */}
                {loading ? (
                  <div style={{ padding: 32, textAlign: 'center', color: brand.textMuted, fontSize: 13 }}>
                    Loading catalog…
                  </div>
                ) : sellableProducts.length === 0 ? (
                  <div style={{ padding: 32, textAlign: 'center', color: brand.textMuted, fontSize: 13 }}>
                    <Package size={24} style={{ margin: '0 auto 8px', opacity: 0.5 }} />
                    <div>No sellable retail items match your filter.</div>
                    <div style={{ marginTop: 10 }}>
                      <OButton variant="gold" size="sm" icon={Plus} onClick={openNewProduct}>
                        Add First Retail Item
                      </OButton>
                    </div>
                  </div>
                ) : (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(175px, 1fr))', gap: 12 }}>
                    {sellableProducts.map((p) => {
                      const soldOut = p.inventory_count !== null && p.inventory_count <= 0;
                      const inCart = cart.find((c) => c.itemType === 'catalog' && c.productId === p.id)?.quantity ?? 0;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          disabled={soldOut}
                          onClick={() => addCatalogToCart(p)}
                          style={{
                            textAlign: 'left',
                            padding: 14,
                            borderRadius: 10,
                            border: `1px solid ${inCart > 0 ? brand.goldDeep : brand.border}`,
                            background: inCart > 0 ? withAlpha(brand.gold, '10') : brand.surfaceAlt,
                            cursor: soldOut ? 'not-allowed' : 'pointer',
                            opacity: soldOut ? 0.5 : 1,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 8,
                            position: 'relative',
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 6 }}>
                            <Chip color="gold">
                              {PRODUCT_CATEGORY_LABELS[p.category as ProductCategory] ?? p.category}
                            </Chip>
                            {inCart > 0 && (
                              <span
                                style={{
                                  padding: '2px 7px',
                                  borderRadius: 12,
                                  background: brand.goldDeep,
                                  color: brand.white,
                                  fontSize: 12,
                                  fontWeight: 800,
                                  fontFamily: fonts.mono,
                                }}
                              >
                                ×{inCart}
                              </span>
                            )}
                          </div>
                          <div style={{ fontSize: 13, fontWeight: 700, color: brand.text, lineHeight: 1.3 }}>
                            {p.name}
                          </div>
                          {p.sku && (
                            <div style={{ fontSize: 12, color: brand.textMuted, fontFamily: fonts.mono }}>
                              SKU: {p.sku}
                            </div>
                          )}
                          {isPackProduct(p) && (
                            <div style={{ fontSize: 12, color: packReady(p) ? brand.textMuted : brand.danger }}>
                              {packReady(p) ? `Adds ${p.pack_sessions} session credits` : 'Needs session setup in the catalog'}
                            </div>
                          )}
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 'auto', paddingTop: 4 }}>
                            <span style={{ fontSize: 16, fontWeight: 800, fontFamily: fonts.mono, color: brand.gold }}>
                              {formatUsd(p.dollar_price_cents ?? 0)}
                            </span>
                            <span
                              style={{
                                fontSize: 12,
                                fontWeight: 600,
                                color: soldOut
                                  ? brand.danger
                                  : p.inventory_count !== null && p.inventory_count <= 5
                                    ? brand.warning
                                    : brand.textMuted,
                              }}
                            >
                              {soldOut
                                ? 'Sold out'
                                : p.inventory_count !== null
                                  ? `${p.inventory_count} left`
                                  : 'Unlimited'}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </OCard>
            </div>

            {/* Right Column: Cart + Customer + Checkout */}
            <OCard>
              {completedReceipt ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: brand.success }}>
                    <CheckCircle2 size={24} />
                    <div>
                      <div style={{ fontSize: 16, fontWeight: 800, fontFamily: fonts.display }}>
                        Sale Completed
                      </div>
                      <div style={{ fontSize: 12, color: brand.textMuted }}>
                        Order #{completedReceipt.orderId.slice(0, 8).toUpperCase()} · {completedReceipt.customerName}
                      </div>
                    </div>
                  </div>

                  <div style={{ padding: 14, borderRadius: 8, background: brand.surfaceAlt, border: `1px solid ${brand.border}` }}>
                    {completedReceipt.items.map((it, idx) => (
                      <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, padding: '4px 0' }}>
                        <span>{it.name} ×{it.quantity}</span>
                        <span style={{ fontFamily: fonts.mono, fontWeight: 700 }}>{formatUsd(it.lineTotalCents)}</span>
                      </div>
                    ))}
                    <div style={{ borderTop: `1px solid ${brand.border}`, marginTop: 8, paddingTop: 8, display: 'flex', justifyContent: 'space-between', fontSize: 15, fontWeight: 800, color: brand.gold }}>
                      <span>Total Paid</span>
                      <span style={{ fontFamily: fonts.mono }}>{formatUsd(completedReceipt.totalCents)}</span>
                    </div>
                    {completedReceipt.cardLast4 && (
                      <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 6 }}>
                        Card: {(completedReceipt.cardBrand ?? 'CARD').toUpperCase()} ···· {completedReceipt.cardLast4}
                      </div>
                    )}
                    {completedReceipt.receiptEmail && (
                      <div style={{ fontSize: 12, color: completedReceipt.receiptSent ? brand.success : brand.textMuted, marginTop: 4 }}>
                        {completedReceipt.receiptSent
                          ? `Receipt emailed to ${completedReceipt.receiptEmail}`
                          : `Receipt not sent yet (${completedReceipt.receiptEmail})`}
                      </div>
                    )}
                    {completedReceipt.problems.length > 0 && (
                      <div role="alert" style={{ fontSize: 12, color: brand.danger, marginTop: 8, fontWeight: 600 }}>
                        {completedReceipt.problems.map((problem) => <div key={problem}>{problem}</div>)}
                        <div style={{ marginTop: 6 }}>
                          <OButton variant="secondary" size="sm" loading={recovering === completedReceipt.orderId} onClick={() => recoverSale(completedReceipt.orderId)}>
                            Retry without charging
                          </OButton>
                        </div>
                      </div>
                    )}
                  </div>

                  <OButton variant="gold" icon={Plus} onClick={resetSale} style={{ width: '100%', justifyContent: 'center' }}>
                    Start New Sale
                  </OButton>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <ShoppingBag size={18} color={brand.gold} />
                      <span style={{ fontSize: 15, fontWeight: 800, fontFamily: fonts.display }}>
                        Current Sale
                      </span>
                    </div>
                    {cart.length > 0 && (
                      <button
                        type="button"
                        onClick={resetSale}
                        style={{ background: 'none', border: 'none', color: brand.textMuted, fontSize: 12, cursor: 'pointer', fontWeight: 600 }}
                      >
                        Clear Cart
                      </button>
                    )}
                  </div>

                  {/* Cart items */}
                  {cart.length === 0 ? (
                    <div style={{ padding: '24px 12px', textAlign: 'center', color: brand.textMuted, fontSize: 12, background: brand.surfaceAlt, borderRadius: 8 }}>
                      Click any catalog item on the left or add a custom line item to start a sale.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {cart.map((item) => (
                        <div
                          key={item.key}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 10,
                            padding: '8px 10px',
                            borderRadius: 8,
                            background: brand.surfaceAlt,
                            border: `1px solid ${brand.border}`,
                          }}
                        >
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontSize: 12, fontWeight: 700, color: brand.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {item.name}
                            </div>
                            <div style={{ fontSize: 12, color: brand.textMuted, fontFamily: fonts.mono }}>
                              {formatUsd(item.unitPriceCents)} ea
                              {item.itemType === 'custom' ? ' · custom' : ''}
                            </div>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                            <button
                              type="button"
                              aria-label={`Decrease quantity for ${item.name}`}
                              onClick={() => updateCartQty(item.key, -1)}
                              style={{ width: 24, height: 24, borderRadius: 5, border: `1px solid ${brand.border}`, background: brand.surface, color: brand.text, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                            >
                              <Minus size={12} />
                            </button>
                            <span style={{ minWidth: 22, textAlign: 'center', fontSize: 12, fontWeight: 700, fontFamily: fonts.mono }}>
                              {item.quantity}
                            </span>
                            <button
                              type="button"
                              aria-label={`Increase quantity for ${item.name}`}
                              onClick={() => updateCartQty(item.key, 1)}
                              style={{ width: 24, height: 24, borderRadius: 5, border: `1px solid ${brand.border}`, background: brand.surface, color: brand.text, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                            >
                              <Plus size={12} />
                            </button>
                          </div>
                          <div style={{ fontSize: 12, fontWeight: 700, fontFamily: fonts.mono, minWidth: 58, textAlign: 'right' }}>
                            {formatUsd(item.unitPriceCents * item.quantity)}
                          </div>
                          <button
                            type="button"
                            aria-label={`Remove ${item.name}`}
                            onClick={() => removeCartItem(item.key)}
                            style={{ background: 'none', border: 'none', color: brand.textMuted, cursor: 'pointer', padding: 2 }}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Promo code */}
                  {cart.length > 0 && !pendingIntent && (
                    <div>
                      <label style={labelStyle}>Promo Code (optional)</label>
                      {appliedPromo ? (
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            padding: '8px 10px',
                            borderRadius: 7,
                            background: brand.successBg,
                            border: `1px solid ${brand.success}`,
                            fontSize: 12,
                            color: brand.success,
                            fontWeight: 700,
                          }}
                        >
                          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <Tag size={13} />
                            {appliedPromo.code} (
                            {appliedPromo.discountType === 'percent'
                              ? `${appliedPromo.discountValue}% off`
                              : `${formatUsd(appliedPromo.discountValue)} off`}
                            )
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setAppliedPromo(null);
                              setPromoInput('');
                              invalidatePendingCheckout();
                            }}
                            style={{ background: 'none', border: 'none', color: brand.success, cursor: 'pointer' }}
                          >
                            <X size={14} />
                          </button>
                        </div>
                      ) : (
                        <div style={{ display: 'flex', gap: 8 }}>
                          <input
                            style={inputStyle}
                            value={promoInput}
                            onChange={(e) => setPromoInput(e.target.value)}
                            placeholder="Enter promo code"
                          />
                          <OButton
                            type="button"
                            variant="secondary"
                            size="sm"
                            loading={promoLoading}
                            onClick={handleApplyPromo}
                          >
                            Apply
                          </OButton>
                        </div>
                      )}
                      {promoError && (
                        <div style={{ fontSize: 12, color: brand.danger, marginTop: 4 }}>{promoError}</div>
                      )}
                    </div>
                  )}

                  {/* Totals summary */}
                  {cart.length > 0 && (
                    <div
                      style={{
                        padding: 12,
                        borderRadius: 8,
                        background: brand.surfaceAlt,
                        border: `1px solid ${brand.border}`,
                        fontSize: 12,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 5,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', color: brand.textMuted }}>
                        <span>Subtotal</span>
                        <span style={{ fontFamily: fonts.mono }}>{formatUsd(totals.subtotalCents)}</span>
                      </div>
                      {totals.discountCents > 0 && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', color: brand.success }}>
                          <span>Promo ({appliedPromo?.code})</span>
                          <span style={{ fontFamily: fonts.mono }}>-{formatUsd(totals.discountCents)}</span>
                        </div>
                      )}
                      {totals.taxCents > 0 && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', color: brand.textMuted }}>
                          <span>Tax ({(totals.taxRateBps / 100).toFixed(2)}%)</span>
                          <span style={{ fontFamily: fonts.mono }}>{formatUsd(totals.taxCents)}</span>
                        </div>
                      )}
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          paddingTop: 8,
                          marginTop: 4,
                          borderTop: `1px solid ${brand.border}`,
                          fontSize: 16,
                          fontWeight: 800,
                          color: brand.gold,
                        }}
                      >
                        <span>Total</span>
                        <span style={{ fontFamily: fonts.mono }}>{formatUsd(totals.totalCents)}</span>
                      </div>
                    </div>
                  )}

                  {/* Customer selection (hidden once Stripe Elements is mounted) */}
                  {cart.length > 0 && !pendingIntent && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                      <div>
                        <label style={labelStyle}>Customer</label>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                          <button
                            type="button"
                            onClick={() => { setCustomerType('family'); invalidatePendingCheckout(); }}
                            style={{
                              padding: '8px 10px',
                              borderRadius: 7,
                              fontSize: 12,
                              fontWeight: 700,
                              cursor: 'pointer',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: 6,
                              background: customerType === 'family' ? brand.dark : brand.surfaceAlt,
                              color: customerType === 'family' ? brand.gold : brand.textMuted,
                              border: `1px solid ${customerType === 'family' ? brand.goldDeep : brand.border}`,
                            }}
                          >
                            <UserCheck size={14} /> Existing Family
                          </button>
                          <button
                            type="button"
                            onClick={() => { setCustomerType('walk_in'); invalidatePendingCheckout(); }}
                            style={{
                              padding: '8px 10px',
                              borderRadius: 7,
                              fontSize: 12,
                              fontWeight: 700,
                              cursor: 'pointer',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: 6,
                              background: customerType === 'walk_in' ? brand.dark : brand.surfaceAlt,
                              color: customerType === 'walk_in' ? brand.gold : brand.textMuted,
                              border: `1px solid ${customerType === 'walk_in' ? brand.goldDeep : brand.border}`,
                            }}
                          >
                            <User size={14} /> Walk-in Customer
                          </button>
                        </div>
                      </div>

                      {customerType === 'family' ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                          <input
                            style={inputStyle}
                            value={familySearch}
                            onChange={(e) => setFamilySearch(e.target.value)}
                            placeholder="Search family or athlete name…"
                          />
                          <select
                            style={inputStyle}
                            value={selectedFamilyId}
                            onChange={(e) => { setSelectedFamilyId(e.target.value); invalidatePendingCheckout(); }}
                          >
                            <option value="">— Select a family —</option>
                            {filteredFamilies.map((f) => (
                              <option key={f.id} value={f.id}>
                                {f.parentName}
                                {f.kidNames.length > 0 ? ` (${f.kidNames.join(', ')})` : ''}
                                {f.hasSavedCard ? ` · ${(f.cardBrand ?? 'Card').toUpperCase()} ···· ${f.cardLast4}` : ''}
                              </option>
                            ))}
                          </select>

                          {selectedFamily && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: 10, borderRadius: 7, background: brand.surfaceAlt, border: `1px solid ${brand.border}` }}>
                              <div style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, textTransform: 'uppercase' }}>
                                Payment Method
                              </div>
                              {selectedFamily.hasSavedCard && (
                                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, cursor: 'pointer' }}>
                                  <input
                                    type="radio"
                                    name="pos-payment-mode"
                                    checked={paymentMode === 'saved_card'}
                                    onChange={() => { setPaymentMode('saved_card'); invalidatePendingCheckout(); }}
                                  />
                                  <span>
                                    Saved Card ({(selectedFamily.cardBrand ?? 'CARD').toUpperCase()} ···· {selectedFamily.cardLast4})
                                  </span>
                                </label>
                              )}
                              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, cursor: 'pointer' }}>
                                <input
                                  type="radio"
                                  name="pos-payment-mode"
                                  checked={paymentMode === 'new_card'}
                                  onChange={() => { setPaymentMode('new_card'); invalidatePendingCheckout(); }}
                                />
                                <span>New Card (Stripe Elements)</span>
                              </label>
                            </div>
                          )}

                          {needsAthlete && selectedFamily && (
                            <div>
                              <label style={labelStyle} htmlFor="pos-athlete">Athlete for the sessions</label>
                              {selectedFamily.kids.length === 0 ? (
                                <div style={{ fontSize: 12, color: brand.danger }}>This family has no athlete on file.</div>
                              ) : (
                                <select id="pos-athlete" style={inputStyle} value={athleteId} onChange={(e) => { setKidId(e.target.value); invalidatePendingCheckout(); }}>
                                  <option value="">— Choose an athlete —</option>
                                  {selectedFamily.kids.map((kid) => <option key={kid.id} value={kid.id}>{kid.name}</option>)}
                                </select>
                              )}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div>
                          {needsAthlete && (
                            <div role="alert" style={{ fontSize: 12, color: brand.danger, marginBottom: 8 }}>
                              Session packs need a family and athlete. Choose Existing Family.
                            </div>
                          )}
                          <label style={labelStyle}>Customer Name (optional)</label>
                          <input
                            style={inputStyle}
                            value={walkInName}
                            onChange={(e) => { setWalkInName(e.target.value); invalidatePendingCheckout(); }}
                            placeholder="Walk-in Customer"
                          />
                        </div>
                      )}

                      {/* Optional receipt email */}
                      <div>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, marginBottom: 6, cursor: 'pointer' }}>
                          <input
                            type="checkbox"
                            checked={sendReceipt}
                            onChange={(e) => { setSendReceipt(e.target.checked); invalidatePendingCheckout(); }}
                          />
                          <span>Email receipt</span>
                        </label>
                        {sendReceipt && (
                          <input
                            type="email"
                            style={inputStyle}
                            value={receiptEmail}
                            onChange={(e) => { setReceiptEmail(e.target.value); invalidatePendingCheckout(); }}
                            placeholder="customer@example.com"
                          />
                        )}
                      </div>
                    </div>
                  )}

                  {checkoutError && (
                    <div
                      role="alert"
                      style={{
                        padding: '10px 12px',
                        borderRadius: 8,
                        background: brand.dangerBg,
                        border: `1px solid ${brand.danger}`,
                        color: brand.danger,
                        fontSize: 12,
                        fontWeight: 600,
                      }}
                    >
                      {checkoutError}
                    </div>
                  )}

                  {/* Checkout CTA or Stripe Elements Card Entry */}
                  {cart.length > 0 && pendingIntent && stripePromise ? (
                    <PosStripeCardForm
                      stripe={stripePromise}
                      clientSecret={pendingIntent.clientSecret}
                      appearance={STRIPE_APPEARANCE}
                      orderId={pendingIntent.orderId}
                      totalCents={pendingIntent.totalCents}
                      onCancel={() => {
                        setPendingIntent(null);
                      }}
                      onCompleted={(res) => {
                        setPendingIntent(null);
                        setCompletedReceipt({
                          orderId: res.orderId,
                          paymentIntentId: res.paymentIntentId,
                          customerName:
                            customerType === 'family'
                              ? selectedFamily?.parentName ?? 'Family'
                              : walkInName.trim() || 'Walk-in Customer',
                          items: cart.map((c) => ({
                            name: c.name,
                            quantity: c.quantity,
                            lineTotalCents: c.unitPriceCents * c.quantity,
                          })),
                          subtotalCents: totals.subtotalCents,
                          discountCents: totals.discountCents,
                          taxCents: totals.taxCents,
                          totalCents: res.totalCents,
                          cardBrand: res.cardBrand,
                          cardLast4: res.cardLast4,
                          receiptSent: res.receiptSent,
                          receiptEmail: res.sale?.receipt_email ?? null,
                          problems: res.sale?.problems ?? [],
                        });
                        flash('Sale completed and recorded in Billing & Revenue Reports');
                        loadContext();
                      }}
                    />
                  ) : cart.length > 0 ? (
                    <OButton
                      variant="gold"
                      icon={CreditCard}
                      loading={charging}
                      disabled={!locationConnected || charging || (customerType === 'family' && !selectedFamilyId)}
                      onClick={handleStartCheckout}
                      style={{ width: '100%', justifyContent: 'center' }}
                    >
                      {charging
                        ? 'Processing…'
                        : customerType === 'family' && paymentMode === 'saved_card' && selectedFamily?.hasSavedCard
                          ? `Charge Saved Card · ${formatUsd(totals.totalCents)}`
                          : `Enter Card · ${formatUsd(totals.totalCents)}`}
                    </OButton>
                  ) : null}
                </div>
              )}
            </OCard>
          </div>
        )}

        {/* ── TAB 2: RETAIL & MISC CATALOG MANAGEMENT ───────────────────── */}
        {tab === 'catalog' && (
          <OCard padding={0}>
            <div style={{ padding: '14px 18px', borderBottom: `1px solid ${brand.border}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontSize: 14, fontWeight: 700 }}>Products & Retail Catalog</div>
                <div style={{ fontSize: 12, color: brand.textMuted }}>
                  Manage cash-priced retail items, drop-ins, and dual points/cash products.
                </div>
              </div>
              <OButton variant="gold" size="sm" icon={Plus} onClick={openNewProduct}>
                Add Item
              </OButton>
            </div>
            <div className="portal-table-scroll">
              <table className="gx-table" style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ background: brand.surfaceAlt, borderBottom: `1px solid ${brand.border}` }}>
                    {['Item', 'SKU', 'Category', 'Retail Price', 'Points Cost', 'Stock', 'Status', 'Actions'].map((h, i) => (
                      <th
                        key={h}
                        style={{
                          padding: '10px 14px',
                          textAlign: i === 3 || i === 4 || i === 5 ? 'right' : 'left',
                          fontSize: 12,
                          fontWeight: 800,
                          color: brand.textMuted,
                          letterSpacing: 0.8,
                          textTransform: 'uppercase',
                        }}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {products.length === 0 ? (
                    <tr>
                      <td colSpan={8} style={{ padding: 28, textAlign: 'center', color: brand.textMuted, fontSize: 13 }}>
                        No products yet. Click &ldquo;Add Item&rdquo; to create your first retail product.
                      </td>
                    </tr>
                  ) : (
                    products.map((p) => (
                      <tr key={p.id} style={{ borderBottom: `1px solid ${brand.border}`, opacity: p.is_active ? 1 : 0.55 }}>
                        <td style={{ padding: '11px 14px', fontSize: 13, fontWeight: 700 }}>{p.name}</td>
                        <td style={{ padding: '11px 14px', fontSize: 12, fontFamily: fonts.mono, color: brand.textMuted }}>
                          {p.sku ?? '—'}
                        </td>
                        <td style={{ padding: '11px 14px' }}>
                          <Chip color="gold">
                            {PRODUCT_CATEGORY_LABELS[p.category as ProductCategory] ?? p.category}
                          </Chip>
                        </td>
                        <td style={{ padding: '11px 14px', textAlign: 'right', fontFamily: fonts.mono, fontWeight: 700, color: p.is_purchasable ? brand.gold : brand.textMuted }}>
                          {p.is_purchasable && p.dollar_price_cents != null
                            ? formatUsd(p.dollar_price_cents)
                            : '—'}
                        </td>
                        <td style={{ padding: '11px 14px', textAlign: 'right', fontFamily: fonts.mono, color: brand.textMuted }}>
                          {p.is_redeemable && p.points_cost != null ? `${p.points_cost} pts` : '—'}
                        </td>
                        <td style={{ padding: '11px 14px', textAlign: 'right', fontFamily: fonts.mono }}>
                          {p.inventory_count !== null ? String(p.inventory_count) : '∞'}
                        </td>
                        <td style={{ padding: '11px 14px' }}>
                          <Chip color={p.is_active ? 'success' : 'danger'}>
                            {p.is_active ? 'ACTIVE' : 'INACTIVE'}
                          </Chip>
                        </td>
                        <td style={{ padding: '11px 14px' }}>
                          <div style={{ display: 'flex', gap: 6 }}>
                            <OButton variant="secondary" size="sm" icon={Edit2} onClick={() => openEditProduct(p)}>
                              Edit
                            </OButton>
                            <OButton variant="ghost" size="sm" onClick={() => handleToggleProductActive(p)}>
                              {p.is_active ? 'Deactivate' : 'Activate'}
                            </OButton>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </OCard>
        )}

        {/* ── TAB 3: RECENT POS SALES ───────────────────────────────────── */}
        {tab === 'history' && (
          <OCard padding={0}>
            <div className="portal-table-scroll">
              <table className="gx-table" style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ background: brand.surfaceAlt, borderBottom: `1px solid ${brand.border}` }}>
                    {['Date', 'Customer', 'Items', 'Payment', 'Total', 'Status'].map((h, i) => (
                      <th
                        key={h}
                        style={{
                          padding: '10px 14px',
                          textAlign: i === 4 ? 'right' : 'left',
                          fontSize: 12,
                          fontWeight: 800,
                          color: brand.textMuted,
                          letterSpacing: 0.8,
                          textTransform: 'uppercase',
                        }}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {recentOrders.length === 0 ? (
                    <tr>
                      <td colSpan={6} style={{ padding: 28, textAlign: 'center', color: brand.textMuted, fontSize: 13 }}>
                        No front-desk POS sales recorded yet.
                      </td>
                    </tr>
                  ) : (
                    recentOrders.map((order) => (
                      <tr key={order.id} style={{ borderBottom: `1px solid ${brand.border}` }}>
                        <td style={{ padding: '11px 14px', fontSize: 12, fontFamily: fonts.mono, color: brand.textMuted, whiteSpace: 'nowrap' }}>
                          {new Date(order.paid_at ?? order.created_at).toLocaleString('en-US', {
                            month: 'short',
                            day: 'numeric',
                            hour: 'numeric',
                            minute: '2-digit',
                          })}
                        </td>
                        <td style={{ padding: '11px 14px', fontSize: 13, fontWeight: 700 }}>
                          {order.customer_name || (order.customer_type === 'walk_in' ? 'Walk-in Customer' : 'Family')}
                          {order.customer_type === 'walk_in' && (
                            <span style={{ marginLeft: 6, fontSize: 12, color: brand.textMuted, fontWeight: 600 }}>
                              (Walk-in)
                            </span>
                          )}
                        </td>
                        <td style={{ padding: '11px 14px', fontSize: 12, color: brand.text }}>
                          {(order.pos_order_items ?? [])
                            .map((i) => `${i.name}${i.quantity > 1 ? ` ×${i.quantity}` : ''}`)
                            .join(', ') || 'Retail Sale'}
                          {order.promo_code && (
                            <span style={{ marginLeft: 6, fontSize: 12, color: brand.success }}>
                              ({order.promo_code})
                            </span>
                          )}
                        </td>
                        <td style={{ padding: '11px 14px', fontSize: 12, fontFamily: fonts.mono, color: brand.textMuted }}>
                          {paymentLabel(order)}
                        </td>
                        <td style={{ padding: '11px 14px', textAlign: 'right', fontSize: 13, fontFamily: fonts.mono, fontWeight: 700, color: brand.gold }}>
                          {formatUsd(order.total_cents)}
                        </td>
                        <td style={{ padding: '11px 14px' }}>
                          <Chip color={order.status === 'paid' ? 'success' : order.status === 'failed' ? 'danger' : 'warning'}>
                            {order.status === 'pending' && order.pos_order_payments?.some((part) => part.status === 'paid')
                              ? 'PART PAID'
                              : order.status.toUpperCase()}
                          </Chip>
                          {[order.fulfillment_error, order.receipt_error && `Receipt not sent: ${order.receipt_error}`].filter(Boolean).map((problem) => (
                            <div key={problem as string} style={{ fontSize: 12, color: brand.danger, marginTop: 4, maxWidth: 260 }}>{problem}</div>
                          ))}
                          <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                            {(order.fulfillment_error || order.receipt_error || (order.status === 'pending' && order.pos_order_payments?.length)) ? (
                              <OButton variant="secondary" size="sm" loading={recovering === order.id} onClick={() => recoverSale(order.id)}>
                                {order.status === 'pending' ? 'Check payment' : 'Retry'}
                              </OButton>
                            ) : null}
                            {order.pos_order_payments?.find((part) => part.status === 'pending' && part.checkout_url) && (
                              <OButton variant="ghost" size="sm" onClick={() => {
                                const url = order.pos_order_payments!.find((part) => part.status === 'pending' && part.checkout_url)!.checkout_url!;
                                navigator.clipboard.writeText(url).then(() => flash('Payment link copied'), () => flash(url));
                              }}>
                                Copy link
                              </OButton>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </OCard>
        )}
      </div>

      {/* ── Add / Edit Retail Product Modal ─────────────────────────────── */}
      {editingProduct !== null && (
        <OOverlay zIndex={220} onClick={() => setEditingProduct(null)}>
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: 500,
              maxWidth: '94vw',
              background: brand.surface,
              borderRadius: 12,
              border: `1px solid ${brand.border}`,
              boxShadow: '0 16px 48px rgba(0,0,0,0.3)',
              overflow: 'hidden',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px 22px', borderBottom: `1px solid ${brand.border}` }}>
              <div style={{ fontSize: 16, fontWeight: 700, fontFamily: fonts.display }}>
                {editingProduct === 'new' ? 'Add Retail / Catalog Item' : 'Edit Catalog Item'}
              </div>
              <button type="button" onClick={() => setEditingProduct(null)} style={{ background: 'none', border: 'none', cursor: 'pointer' }}>
                <X size={16} color={brand.textMuted} />
              </button>
            </div>
            <form onSubmit={handleSaveProduct} style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div style={{ gridColumn: '1 / -1' }}>
                  <label style={labelStyle}>Product Name</label>
                  <input
                    required
                    autoFocus
                    style={inputStyle}
                    value={productForm.name}
                    onChange={(e) => setProductForm((f) => ({ ...f, name: e.target.value }))}
                    placeholder="e.g. Infinite Hitting T-Shirt"
                  />
                </div>
                <div>
                  <label style={labelStyle}>Category</label>
                  <select
                    style={inputStyle}
                    value={productForm.category}
                    onChange={(e) => setProductForm((f) => ({ ...f, category: e.target.value as ProductCategory }))}
                  >
                    {PRODUCT_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {PRODUCT_CATEGORY_LABELS[cat]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label style={labelStyle}>SKU (optional)</label>
                  <input
                    style={inputStyle}
                    value={productForm.sku}
                    onChange={(e) => setProductForm((f) => ({ ...f, sku: e.target.value }))}
                    placeholder="e.g. TEE-BLK-M"
                  />
                </div>
              </div>

              {productForm.category === 'sessions' && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  <div>
                    <label style={labelStyle} htmlFor="pack-type">Session type</label>
                    <select id="pack-type" style={inputStyle} value={productForm.packSessionTypeId} onChange={(e) => setProductForm((f) => ({ ...f, packSessionTypeId: e.target.value }))}>
                      <option value="">— Not set —</option>
                      {sessionTypes.map((type) => <option key={type.id} value={type.id}>{type.name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label style={labelStyle} htmlFor="pack-sessions">Sessions in pack</label>
                    <input id="pack-sessions" type="number" min="1" max="52" step="1" style={inputStyle} value={productForm.packSessions} onChange={(e) => setProductForm((f) => ({ ...f, packSessions: e.target.value }))} />
                  </div>
                  <div style={{ gridColumn: '1 / -1', fontSize: 12, color: brand.textMuted }}>
                    A paid pack adds these session credits to the chosen athlete. A pack without both settings cannot be sold. For a single visit fee with no credits, use Drop-In.
                  </div>
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, padding: 12, borderRadius: 8, background: brand.surfaceAlt, border: `1px solid ${brand.border}` }}>
                <div>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, fontWeight: 700, marginBottom: 8, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={productForm.isPurchasable}
                      onChange={(e) => setProductForm((f) => ({ ...f, isPurchasable: e.target.checked }))}
                    />
                    Sellable at POS (Cash/Card)
                  </label>
                  {productForm.isPurchasable && (
                    <input
                      type="number"
                      step="0.01"
                      min="0.50"
                      required
                      style={inputStyle}
                      value={productForm.dollarPrice}
                      onChange={(e) => setProductForm((f) => ({ ...f, dollarPrice: e.target.value }))}
                      placeholder="24.99"
                    />
                  )}
                </div>
                <div>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, fontWeight: 700, marginBottom: 8, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={productForm.isRedeemable}
                      onChange={(e) => setProductForm((f) => ({ ...f, isRedeemable: e.target.checked }))}
                    />
                    Redeemable with Points
                  </label>
                  {productForm.isRedeemable && (
                    <input
                      type="number"
                      step="1"
                      min="1"
                      required
                      style={inputStyle}
                      value={productForm.pointsCost}
                      onChange={(e) => setProductForm((f) => ({ ...f, pointsCost: e.target.value }))}
                      placeholder="500"
                    />
                  )}
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, alignItems: 'center' }}>
                <div>
                  <label style={labelStyle}>Stock Count (blank = unlimited)</label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    style={inputStyle}
                    value={productForm.inventory}
                    onChange={(e) => setProductForm((f) => ({ ...f, inventory: e.target.value }))}
                    placeholder="Unlimited"
                  />
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer', marginTop: 18 }}>
                  <input
                    type="checkbox"
                    checked={productForm.isActive}
                    onChange={(e) => setProductForm((f) => ({ ...f, isActive: e.target.checked }))}
                  />
                  Active (available for sale)
                </label>
              </div>

              {productFormError && (
                <div role="alert" style={{ fontSize: 12, color: brand.danger, fontWeight: 600 }}>
                  {productFormError}
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 6 }}>
                <OButton type="button" variant="secondary" onClick={() => setEditingProduct(null)}>
                  Cancel
                </OButton>
                <OButton type="submit" variant="gold" loading={savingProduct}>
                  {editingProduct === 'new' ? 'Create Item' : 'Save Changes'}
                </OButton>
              </div>
            </form>
          </div>
        </OOverlay>
      )}

      <FlashToast message={toast} />
    </div>
  );
}
