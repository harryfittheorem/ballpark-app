'use client';
import { useRef, useState } from 'react';
import { Pencil, Eye, EyeOff, Trash2, Plus } from 'lucide-react';
import { Badge, Button, Card, CardHeader, Input, Select, TextArea } from '@/components/ui';
import { StaffSection, Notice } from '@/components/staff/StaffUI';
import {
  OFFERING_TYPES,
  formatOfferingPrice,
  getBillingTypeLabel,
  type OfferingType,
} from '@/lib/enrollmentCatalog';
import type { Catalog, ManagedOffering } from '@/lib/tenantOfferings';
import { saveOffering } from './offeringActions';

export default function OfferingManager({ initial }: { initial: Catalog }) {
  const [catalog, setCatalog] = useState(initial);
  const [type, setType] = useState<OfferingType>('membership');
  const [editing, setEditing] = useState<ManagedOffering | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const editor = useRef<HTMLDivElement>(null);
  const messageRef = useRef<HTMLDivElement>(null);
  const [reset, setReset] = useState(0);
  const monthly = type === 'membership' || type === 'individual_membership';
  function edit(plan: ManagedOffering | null) {
    setEditing(plan);
    if (plan) setType(plan.offeringType);
    setMessage(null);
    setReset((n) => n + 1);
    requestAnimationFrame(() => {
      editor.current?.scrollIntoView({ block: 'start' });
      editor.current?.querySelector<HTMLInputElement>('[name=name]')?.focus({ preventScroll: true });
    });
  }
  async function save(action: string, plan: ManagedOffering | null, form = new FormData()) {
    if (busy) return;
    if (
      action === 'delete' &&
      !window.confirm(
        `Delete “${plan?.name}” from member enrollment? This cannot be undone. Existing enrollments and billing will not change.`,
      )
    )
      return;
    form.set('revision', catalog.revision);
    form.set('action', action);
    if (plan) form.set('id', plan.id);
    setBusy(true);
    setMessage(null);
    try {
      const result = await saveOffering(form);
      if (!result.catalog) setMessage({ error: true, text: result.error });
      else {
        setCatalog(result.catalog);
        if (action === 'edit' || action === 'create') {
          setEditing(null);
          setReset((n) => n + 1);
        }
        setMessage({
          error: false,
          text: `Offering ${{ create: 'created', edit: 'updated', hide: 'hidden', show: 'shown', delete: 'deleted' }[action]}. Changes apply to new enrollments.`,
        });
      }
    } catch {
      setMessage({ error: true, text: 'Could not confirm the save. Reload before trying again.' });
    } finally {
      setBusy(false);
      requestAnimationFrame(() => messageRef.current?.scrollIntoView({ block: 'center' }));
    }
  }
  return (
    <>
      <div ref={messageRef} aria-live="polite">
        {message && <Notice tone={message.error ? 'danger' : 'success'}>{message.text}</Notice>}
      </div>
      <div ref={editor} className="scroll-mt-24">
        <Card accent padding="lg">
          <CardHeader
            title={editing ? `Edit Plan · ${editing.name}` : 'Add a Plan'}
            subtitle="Active offerings appear in Enroll New Member. Changes do not affect existing enrollments or subscriptions."
          />
          <form
            key={reset}
            className="mt-5 grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              void save(editing ? 'edit' : 'create', editing, new FormData(e.currentTarget));
            }}
          >
            <fieldset disabled={busy} className="grid min-w-0 gap-4 sm:grid-cols-2">
              <Select
                id="offering-type"
                label="Offering Type"
                value={type}
                disabled={!!editing}
                onChange={(e) => setType(e.target.value as OfferingType)}
              >
                {OFFERING_TYPES.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </Select>
              <input type="hidden" name="offeringType" value={type} />
              <Input
                id="offering-name"
                name="name"
                label="Plan Name"
                required
                maxLength={100}
                defaultValue={editing?.name}
              />
              <Input
                id="offering-price"
                name="price"
                label={monthly ? 'Monthly price (USD)' : 'One-time price (USD)'}
                type="number"
                required
                step="0.01"
                min={type === 'package' ? 0 : 0.5}
                max={999999.99}
                defaultValue={editing ? (editing.amountCents / 100).toFixed(2) : undefined}
                helper={type === 'package' ? 'Enter 0 for a complimentary package.' : undefined}
              />
              <Input
                id="offering-order"
                name="sortOrder"
                label="Sort Order"
                type="number"
                min={0}
                max={99999}
                required
                defaultValue={editing?.sortOrder ?? 10}
                helper="Lower numbers appear first."
              />
              {(monthly || type === 'package') && (
                <Input
                  key={type}
                  id="lessons"
                  name="lessons"
                  label={monthly ? 'Lessons per month' : 'Lesson credits'}
                  type="number"
                  min={1}
                  max={9999}
                  required={!monthly}
                  defaultValue={editing?.lessonsPerMonth ?? editing?.lessonCount ?? undefined}
                  helper={
                    monthly
                      ? 'Optional plan detail, not a booking limit. Keep the description and benefits consistent.'
                      : 'Credits assigned to a new package.'
                  }
                />
              )}
              {type === 'cage_rental' && (
                <>
                  <Select
                    id="rentalType"
                    name="rentalType"
                    label="Rental type"
                    defaultValue={editing?.rentalType}
                  >
                    <option value="individual">Individual</option>
                    <option value="team">Team</option>
                  </Select>
                  <Select
                    id="duration"
                    name="duration"
                    label="Duration"
                    defaultValue={editing?.durationMinutes}
                  >
                    <option value="30">30 minutes</option>
                    <option value="60">60 minutes</option>
                  </Select>
                </>
              )}
              <TextArea
                id="offering-description"
                name="description"
                label="Description"
                maxLength={2000}
                defaultValue={editing?.description}
              />
              <TextArea
                id="benefits"
                name="benefits"
                label="Benefits"
                helper="One benefit per line"
                defaultValue={editing?.benefits.join('\n')}
              />
            </fieldset>
            <div className="st-form-foot flex flex-wrap gap-3">
              {editing && (
                <Button type="button" variant="secondary" disabled={busy} onClick={() => edit(null)}>
                  Cancel
                </Button>
              )}
              <Button type="submit" disabled={busy} icon={editing ? undefined : <Plus size={15} />}>
                {editing ? 'Save changes' : 'Create Plan'}
              </Button>
            </div>
          </form>
        </Card>
      </div>
      {OFFERING_TYPES.map((category) => {
        const plans = catalog.plans.filter((p) => p.offeringType === category.id);
        return (
          <StaffSection key={category.id} title={category.label} count={plans.length}>
            {!plans.length ? (
              <p className="text-sm text-fg-2">
                No plans. Choose {category.label} under Add a Plan to create one.
              </p>
            ) : (
              <Card padding="none">
                <ul className="st-list">
                  {plans.map((plan) => (
                    <li key={plan.id} className="st-row flex-col gap-3 md:flex-row md:flex-wrap md:items-center">
                      <div className="st-row-main min-w-0 space-y-1 [overflow-wrap:anywhere]">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="st-row-title text-base">{plan.name}</span>
                          <Badge tone={plan.active ? 'success' : 'neutral'}>
                            {plan.active ? 'Active' : 'Hidden'}
                          </Badge>
                        </div>
                        <p className="text-sm text-gold">
                          {formatOfferingPrice(plan)} · {getBillingTypeLabel(plan.billingType)} · Sort{' '}
                          {plan.sortOrder}
                          {plan.lessonCount ? ` · ${plan.lessonCount} credits` : ''}
                          {plan.lessonsPerMonth ? ` · ${plan.lessonsPerMonth} lessons/month` : ''}
                          {plan.rentalType ? ` · ${plan.rentalType} · ${plan.durationMinutes} min` : ''}
                        </p>
                        <p className="text-sm text-fg-2">{plan.description}</p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          disabled={busy || !!editing}
                          variant="secondary"
                          size="sm"
                          icon={<Pencil size={14} />}
                          onClick={() => edit(plan)}
                        >
                          Edit
                        </Button>
                        <Button
                          type="button"
                          disabled={busy || !!editing}
                          variant="secondary"
                          size="sm"
                          icon={plan.active ? <EyeOff size={14} /> : <Eye size={14} />}
                          onClick={() => save(plan.active ? 'hide' : 'show', plan)}
                        >
                          {plan.active ? 'Hide' : 'Show'}
                        </Button>
                        <Button
                          type="button"
                          disabled={busy || !!editing}
                          variant="danger"
                          size="sm"
                          icon={<Trash2 size={14} />}
                          onClick={() => save('delete', plan)}
                        >
                          Delete
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </StaffSection>
        );
      })}
    </>
  );
}
