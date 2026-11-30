-- Seed the 6 canonical IH reward products for any tenant that has no products yet.
-- Idempotent: WHERE NOT EXISTS guard prevents duplicates on re-run.

INSERT INTO public.products (tenant_id, name, category, points_cost, is_redeemable, is_purchasable, sort_order, is_active)
SELECT
  t.id,
  p.name,
  p.category,
  p.points_cost,
  true,
  false,
  p.sort_order,
  true
FROM public.tenants t
CROSS JOIN (VALUES
  ('T-Shirt',            'apparel',    500,   1),
  ('Water Bottle',       'gear',       300,   2),
  ('Bat Sticker Pack',   'gear',       150,   3),
  ('Youth Baseball Bat', 'equipment',  3500,  4),
  ('Local MLB Tickets',  'experience', 5000,  5),
  ('PS5 Console',        'equipment',  15000, 6)
) AS p(name, category, points_cost, sort_order)
WHERE NOT EXISTS (
  SELECT 1 FROM public.products WHERE tenant_id = t.id
);
