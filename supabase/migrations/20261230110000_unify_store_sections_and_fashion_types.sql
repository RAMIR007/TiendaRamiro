-- Normalize the store taxonomy: only Tecnología, Moda & Calzado and Hogar & Accesorios
-- remain public sections. Preserve the previous category as a product subcategory.
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS subcategory text;

-- The previous constraint only allowed three hard-coded values. Custom article
-- types must be persisted as validated text so the admin can add new types.
ALTER TABLE public.products
  DROP CONSTRAINT IF EXISTS products_fashion_type_check;

ALTER TABLE public.products
  ADD CONSTRAINT products_fashion_type_check
  CHECK (
    fashion_type IS NULL OR (
      fashion_type = lower(btrim(fashion_type))
      AND char_length(fashion_type) BETWEEN 2 AND 40
      AND fashion_type ~ '^[[:alnum:]][[:alnum:] -]{1,39} into first-class product columns.
WITH marked AS (
  SELECT
    id,
    convert_from(
      decode((regexp_match(description, '<!--rx-manual-fashion:v1:([A-Za-z0-9+/=]+)-->'))[1], 'base64'),
      'UTF8'
    )::jsonb AS metadata
  FROM public.products
  WHERE description ~ '<!--rx-manual-fashion:v1:[A-Za-z0-9+/=]+-->'
)
UPDATE public.products AS product
SET
  fashion_type = COALESCE(NULLIF(product.fashion_type, ''), marked.metadata->>'fashionType'),
  brand = COALESCE(NULLIF(product.brand, ''), NULLIF(marked.metadata->>'brand', '')),
  condition = COALESCE(NULLIF(product.condition, ''), marked.metadata->>'condition'),
  description = regexp_replace(
    product.description,
    E'\\n*<!--rx-manual-fashion:v1:[A-Za-z0-9+/=]+-->\\s*$',
    '',
    ''
  )
FROM marked
WHERE product.id = marked.id;

-- The legacy men's/women's clothing categories become Moda article types.
UPDATE public.products
SET
  subcategory = COALESCE(subcategory, CASE category
    WHEN 'ropa-de-hombre' THEN 'Ropa de hombre'
    WHEN 'zapatos-de-hombre' THEN 'Calzado de hombre'
    WHEN 'zapatos-de-mujer' THEN 'Calzado de mujer'
  END),
  fashion_type = COALESCE(fashion_type, CASE category
    WHEN 'ropa-de-hombre' THEN 'ropa de hombre'
    WHEN 'zapatos-de-hombre' THEN 'calzado de hombre'
    WHEN 'zapatos-de-mujer' THEN 'calzado de mujer'
  END),
  brand = COALESCE(brand, CASE WHEN name ILIKE '%Reebok%' THEN 'Reebok' END),
  condition = COALESCE(condition, CASE WHEN name ILIKE '%Reebok%' THEN 'Como nuevo' END),
  category = 'moda'
WHERE category IN ('ropa-de-hombre', 'zapatos-de-hombre', 'zapatos-de-mujer');

-- A footwear listing was historically filed under Deportes; move only that
-- verified shoe listing to Moda. Other sports equipment stays under Hogar.
UPDATE public.products
SET
  category = 'moda',
  subcategory = 'Calzado deportivo',
  fashion_type = COALESCE(fashion_type, 'calzado deportivo'),
  brand = COALESCE(brand, 'Under Armour'),
  condition = COALESCE(condition, 'Como nuevo')
WHERE category = 'deportes'
  AND name ILIKE '%Charged Bandit Trail 3%';

-- Collapse the remaining legacy category keys into the three store sections.
UPDATE public.products
SET
  subcategory = COALESCE(subcategory, CASE category
    WHEN 'camping' THEN 'Camping'
    WHEN 'deportes' THEN 'Deportes'
    WHEN 'electrodomesticos' THEN 'Electrodomésticos'
    WHEN 'estaciones-de-energia' THEN 'Estaciones de energía'
    WHEN 'higiene-personal' THEN 'Higiene personal'
    WHEN 'utiles-del-hogar' THEN 'Útiles del hogar'
  END),
  category = CASE category
    WHEN 'estaciones-de-energia' THEN 'tecnologia'
    ELSE 'hogar'
  END
WHERE category IN (
  'camping', 'deportes', 'electrodomesticos',
  'estaciones-de-energia', 'higiene-personal', 'utiles-del-hogar'
);

-- Persist all existing Moda types plus the legacy clothing/shoe choices as
-- inactive category records. Admins can manage these; public section queries
-- only return active categories.
WITH source_types(label) AS (
  SELECT DISTINCT fashion_type
  FROM public.products
  WHERE category = 'moda' AND fashion_type IS NOT NULL
  UNION
  SELECT unnest(ARRAY[
    'ropa', 'calzado', 'accesorio', 'ropa de hombre',
    'calzado de hombre', 'calzado de mujer', 'calzado deportivo'
  ]::text[])
),
type_keys AS (
  SELECT
    label,
    'tipo-moda-' || left(
      regexp_replace(
        translate(lower(label), 'áéíóúüñ', 'aeiouun'),
        '[^a-z0-9]+',
        '-',
        'g'
      ),
      22
    ) AS key
  FROM source_types
)
INSERT INTO public.categories (key, label, emoji, active)
SELECT key, initcap(label), '👕', false
FROM type_keys
ON CONFLICT (key) DO UPDATE
SET label = EXCLUDED.label, active = false;

-- Only the three store sections remain active in the public category selector.
UPDATE public.categories
SET active = (key IN ('tecnologia', 'moda', 'hogar'))
WHERE key IN (SELECT key FROM public.categories);

    )
  );

-- Promote the encoded manual-fashion metadata into first-class product columns.
WITH marked AS (
  SELECT
    id,
    convert_from(
      decode((regexp_match(description, '<!--rx-manual-fashion:v1:([A-Za-z0-9+/=]+)-->'))[1], 'base64'),
      'UTF8'
    )::jsonb AS metadata
  FROM public.products
  WHERE description ~ '<!--rx-manual-fashion:v1:[A-Za-z0-9+/=]+-->'
)
UPDATE public.products AS product
SET
  fashion_type = COALESCE(NULLIF(product.fashion_type, ''), marked.metadata->>'fashionType'),
  brand = COALESCE(NULLIF(product.brand, ''), NULLIF(marked.metadata->>'brand', '')),
  condition = COALESCE(NULLIF(product.condition, ''), marked.metadata->>'condition'),
  description = regexp_replace(
    product.description,
    E'\\n*<!--rx-manual-fashion:v1:[A-Za-z0-9+/=]+-->\\s*$',
    '',
    ''
  )
FROM marked
WHERE product.id = marked.id;

-- The legacy men's/women's clothing categories become Moda article types.
UPDATE public.products
SET
  subcategory = COALESCE(subcategory, CASE category
    WHEN 'ropa-de-hombre' THEN 'Ropa de hombre'
    WHEN 'zapatos-de-hombre' THEN 'Calzado de hombre'
    WHEN 'zapatos-de-mujer' THEN 'Calzado de mujer'
  END),
  fashion_type = COALESCE(fashion_type, CASE category
    WHEN 'ropa-de-hombre' THEN 'ropa de hombre'
    WHEN 'zapatos-de-hombre' THEN 'calzado de hombre'
    WHEN 'zapatos-de-mujer' THEN 'calzado de mujer'
  END),
  brand = COALESCE(brand, CASE WHEN name ILIKE '%Reebok%' THEN 'Reebok' END),
  condition = COALESCE(condition, CASE WHEN name ILIKE '%Reebok%' THEN 'Como nuevo' END),
  category = 'moda'
WHERE category IN ('ropa-de-hombre', 'zapatos-de-hombre', 'zapatos-de-mujer');

-- A footwear listing was historically filed under Deportes; move only that
-- verified shoe listing to Moda. Other sports equipment stays under Hogar.
UPDATE public.products
SET
  category = 'moda',
  subcategory = 'Calzado deportivo',
  fashion_type = COALESCE(fashion_type, 'calzado deportivo'),
  brand = COALESCE(brand, 'Under Armour'),
  condition = COALESCE(condition, 'Como nuevo')
WHERE category = 'deportes'
  AND name ILIKE '%Charged Bandit Trail 3%';

-- Collapse the remaining legacy category keys into the three store sections.
UPDATE public.products
SET
  subcategory = COALESCE(subcategory, CASE category
    WHEN 'camping' THEN 'Camping'
    WHEN 'deportes' THEN 'Deportes'
    WHEN 'electrodomesticos' THEN 'Electrodomésticos'
    WHEN 'estaciones-de-energia' THEN 'Estaciones de energía'
    WHEN 'higiene-personal' THEN 'Higiene personal'
    WHEN 'utiles-del-hogar' THEN 'Útiles del hogar'
  END),
  category = CASE category
    WHEN 'estaciones-de-energia' THEN 'tecnologia'
    ELSE 'hogar'
  END
WHERE category IN (
  'camping', 'deportes', 'electrodomesticos',
  'estaciones-de-energia', 'higiene-personal', 'utiles-del-hogar'
);

-- Persist all existing Moda types plus the legacy clothing/shoe choices as
-- inactive category records. Admins can manage these; public section queries
-- only return active categories.
WITH source_types(label) AS (
  SELECT DISTINCT fashion_type
  FROM public.products
  WHERE category = 'moda' AND fashion_type IS NOT NULL
  UNION
  SELECT unnest(ARRAY[
    'ropa', 'calzado', 'accesorio', 'ropa de hombre',
    'calzado de hombre', 'calzado de mujer', 'calzado deportivo'
  ]::text[])
),
type_keys AS (
  SELECT
    label,
    'tipo-moda-' || left(
      regexp_replace(
        translate(lower(label), 'áéíóúüñ', 'aeiouun'),
        '[^a-z0-9]+',
        '-',
        'g'
      ),
      22
    ) AS key
  FROM source_types
)
INSERT INTO public.categories (key, label, emoji, active)
SELECT key, initcap(label), '👕', false
FROM type_keys
ON CONFLICT (key) DO UPDATE
SET label = EXCLUDED.label, active = false;

-- Only the three store sections remain active in the public category selector.
UPDATE public.categories
SET active = (key IN ('tecnologia', 'moda', 'hogar'))
WHERE key IN (SELECT key FROM public.categories);

-- Promote the encoded manual-fashion metadata into first-class product columns.
WITH marked AS (
  SELECT
    id,
    convert_from(
      decode((regexp_match(description, '<!--rx-manual-fashion:v1:([A-Za-z0-9+/=]+)-->'))[1], 'base64'),
      'UTF8'
    )::jsonb AS metadata
  FROM public.products
  WHERE description ~ '<!--rx-manual-fashion:v1:[A-Za-z0-9+/=]+-->'
)
UPDATE public.products AS product
SET
  fashion_type = COALESCE(NULLIF(product.fashion_type, ''), marked.metadata->>'fashionType'),
  brand = COALESCE(NULLIF(product.brand, ''), NULLIF(marked.metadata->>'brand', '')),
  condition = COALESCE(NULLIF(product.condition, ''), marked.metadata->>'condition'),
  description = regexp_replace(
    product.description,
    E'\\n*<!--rx-manual-fashion:v1:[A-Za-z0-9+/=]+-->\\s*$',
    '',
    ''
  )
FROM marked
WHERE product.id = marked.id;

-- The legacy men's/women's clothing categories become Moda article types.
UPDATE public.products
SET
  subcategory = COALESCE(subcategory, CASE category
    WHEN 'ropa-de-hombre' THEN 'Ropa de hombre'
    WHEN 'zapatos-de-hombre' THEN 'Calzado de hombre'
    WHEN 'zapatos-de-mujer' THEN 'Calzado de mujer'
  END),
  fashion_type = COALESCE(fashion_type, CASE category
    WHEN 'ropa-de-hombre' THEN 'ropa de hombre'
    WHEN 'zapatos-de-hombre' THEN 'calzado de hombre'
    WHEN 'zapatos-de-mujer' THEN 'calzado de mujer'
  END),
  brand = COALESCE(brand, CASE WHEN name ILIKE '%Reebok%' THEN 'Reebok' END),
  condition = COALESCE(condition, CASE WHEN name ILIKE '%Reebok%' THEN 'Como nuevo' END),
  category = 'moda'
WHERE category IN ('ropa-de-hombre', 'zapatos-de-hombre', 'zapatos-de-mujer');

-- A footwear listing was historically filed under Deportes; move only that
-- verified shoe listing to Moda. Other sports equipment stays under Hogar.
UPDATE public.products
SET
  category = 'moda',
  subcategory = 'Calzado deportivo',
  fashion_type = COALESCE(fashion_type, 'calzado deportivo'),
  brand = COALESCE(brand, 'Under Armour'),
  condition = COALESCE(condition, 'Como nuevo')
WHERE category = 'deportes'
  AND name ILIKE '%Charged Bandit Trail 3%';

-- Collapse the remaining legacy category keys into the three store sections.
UPDATE public.products
SET
  subcategory = COALESCE(subcategory, CASE category
    WHEN 'camping' THEN 'Camping'
    WHEN 'deportes' THEN 'Deportes'
    WHEN 'electrodomesticos' THEN 'Electrodomésticos'
    WHEN 'estaciones-de-energia' THEN 'Estaciones de energía'
    WHEN 'higiene-personal' THEN 'Higiene personal'
    WHEN 'utiles-del-hogar' THEN 'Útiles del hogar'
  END),
  category = CASE category
    WHEN 'estaciones-de-energia' THEN 'tecnologia'
    ELSE 'hogar'
  END
WHERE category IN (
  'camping', 'deportes', 'electrodomesticos',
  'estaciones-de-energia', 'higiene-personal', 'utiles-del-hogar'
);

-- Persist all existing Moda types plus the legacy clothing/shoe choices as
-- inactive category records. Admins can manage these; public section queries
-- only return active categories.
WITH source_types(label) AS (
  SELECT DISTINCT fashion_type
  FROM public.products
  WHERE category = 'moda' AND fashion_type IS NOT NULL
  UNION
  SELECT unnest(ARRAY[
    'ropa', 'calzado', 'accesorio', 'ropa de hombre',
    'calzado de hombre', 'calzado de mujer', 'calzado deportivo'
  ]::text[])
),
type_keys AS (
  SELECT
    label,
    'tipo-moda-' || left(
      regexp_replace(
        translate(lower(label), 'áéíóúüñ', 'aeiouun'),
        '[^a-z0-9]+',
        '-',
        'g'
      ),
      22
    ) AS key
  FROM source_types
)
INSERT INTO public.categories (key, label, emoji, active)
SELECT key, initcap(label), '👕', false
FROM type_keys
ON CONFLICT (key) DO UPDATE
SET label = EXCLUDED.label, active = false;

-- Only the three store sections remain active in the public category selector.
UPDATE public.categories
SET active = (key IN ('tecnologia', 'moda', 'hogar'))
WHERE key IN (SELECT key FROM public.categories);

    )
  );

-- Promote the encoded manual-fashion metadata into first-class product columns.
WITH marked AS (
  SELECT
    id,
    convert_from(
      decode((regexp_match(description, '<!--rx-manual-fashion:v1:([A-Za-z0-9+/=]+)-->'))[1], 'base64'),
      'UTF8'
    )::jsonb AS metadata
  FROM public.products
  WHERE description ~ '<!--rx-manual-fashion:v1:[A-Za-z0-9+/=]+-->'
)
UPDATE public.products AS product
SET
  fashion_type = COALESCE(NULLIF(product.fashion_type, ''), marked.metadata->>'fashionType'),
  brand = COALESCE(NULLIF(product.brand, ''), NULLIF(marked.metadata->>'brand', '')),
  condition = COALESCE(NULLIF(product.condition, ''), marked.metadata->>'condition'),
  description = regexp_replace(
    product.description,
    E'\\n*<!--rx-manual-fashion:v1:[A-Za-z0-9+/=]+-->\\s*$',
    '',
    ''
  )
FROM marked
WHERE product.id = marked.id;

-- The legacy men's/women's clothing categories become Moda article types.
UPDATE public.products
SET
  subcategory = COALESCE(subcategory, CASE category
    WHEN 'ropa-de-hombre' THEN 'Ropa de hombre'
    WHEN 'zapatos-de-hombre' THEN 'Calzado de hombre'
    WHEN 'zapatos-de-mujer' THEN 'Calzado de mujer'
  END),
  fashion_type = COALESCE(fashion_type, CASE category
    WHEN 'ropa-de-hombre' THEN 'ropa de hombre'
    WHEN 'zapatos-de-hombre' THEN 'calzado de hombre'
    WHEN 'zapatos-de-mujer' THEN 'calzado de mujer'
  END),
  brand = COALESCE(brand, CASE WHEN name ILIKE '%Reebok%' THEN 'Reebok' END),
  condition = COALESCE(condition, CASE WHEN name ILIKE '%Reebok%' THEN 'Como nuevo' END),
  category = 'moda'
WHERE category IN ('ropa-de-hombre', 'zapatos-de-hombre', 'zapatos-de-mujer');

-- A footwear listing was historically filed under Deportes; move only that
-- verified shoe listing to Moda. Other sports equipment stays under Hogar.
UPDATE public.products
SET
  category = 'moda',
  subcategory = 'Calzado deportivo',
  fashion_type = COALESCE(fashion_type, 'calzado deportivo'),
  brand = COALESCE(brand, 'Under Armour'),
  condition = COALESCE(condition, 'Como nuevo')
WHERE category = 'deportes'
  AND name ILIKE '%Charged Bandit Trail 3%';

-- Collapse the remaining legacy category keys into the three store sections.
UPDATE public.products
SET
  subcategory = COALESCE(subcategory, CASE category
    WHEN 'camping' THEN 'Camping'
    WHEN 'deportes' THEN 'Deportes'
    WHEN 'electrodomesticos' THEN 'Electrodomésticos'
    WHEN 'estaciones-de-energia' THEN 'Estaciones de energía'
    WHEN 'higiene-personal' THEN 'Higiene personal'
    WHEN 'utiles-del-hogar' THEN 'Útiles del hogar'
  END),
  category = CASE category
    WHEN 'estaciones-de-energia' THEN 'tecnologia'
    ELSE 'hogar'
  END
WHERE category IN (
  'camping', 'deportes', 'electrodomesticos',
  'estaciones-de-energia', 'higiene-personal', 'utiles-del-hogar'
);

-- Persist all existing Moda types plus the legacy clothing/shoe choices as
-- inactive category records. Admins can manage these; public section queries
-- only return active categories.
WITH source_types(label) AS (
  SELECT DISTINCT fashion_type
  FROM public.products
  WHERE category = 'moda' AND fashion_type IS NOT NULL
  UNION
  SELECT unnest(ARRAY[
    'ropa', 'calzado', 'accesorio', 'ropa de hombre',
    'calzado de hombre', 'calzado de mujer', 'calzado deportivo'
  ]::text[])
),
type_keys AS (
  SELECT
    label,
    'tipo-moda-' || left(
      regexp_replace(
        translate(lower(label), 'áéíóúüñ', 'aeiouun'),
        '[^a-z0-9]+',
        '-',
        'g'
      ),
      22
    ) AS key
  FROM source_types
)
INSERT INTO public.categories (key, label, emoji, active)
SELECT key, initcap(label), '👕', false
FROM type_keys
ON CONFLICT (key) DO UPDATE
SET label = EXCLUDED.label, active = false;

-- Only the three store sections remain active in the public category selector.
UPDATE public.categories
SET active = (key IN ('tecnologia', 'moda', 'hogar'))
WHERE key IN (SELECT key FROM public.categories);

-- Promote the encoded manual-fashion metadata into first-class product columns.
WITH marked AS (
  SELECT
    id,
    convert_from(
      decode((regexp_match(description, '<!--rx-manual-fashion:v1:([A-Za-z0-9+/=]+)-->'))[1], 'base64'),
      'UTF8'
    )::jsonb AS metadata
  FROM public.products
  WHERE description ~ '<!--rx-manual-fashion:v1:[A-Za-z0-9+/=]+-->'
)
UPDATE public.products AS product
SET
  fashion_type = COALESCE(NULLIF(product.fashion_type, ''), marked.metadata->>'fashionType'),
  brand = COALESCE(NULLIF(product.brand, ''), NULLIF(marked.metadata->>'brand', '')),
  condition = COALESCE(NULLIF(product.condition, ''), marked.metadata->>'condition'),
  description = regexp_replace(
    product.description,
    E'\\n*<!--rx-manual-fashion:v1:[A-Za-z0-9+/=]+-->\\s*$',
    '',
    ''
  )
FROM marked
WHERE product.id = marked.id;

-- The legacy men's/women's clothing categories become Moda article types.
UPDATE public.products
SET
  subcategory = COALESCE(subcategory, CASE category
    WHEN 'ropa-de-hombre' THEN 'Ropa de hombre'
    WHEN 'zapatos-de-hombre' THEN 'Calzado de hombre'
    WHEN 'zapatos-de-mujer' THEN 'Calzado de mujer'
  END),
  fashion_type = COALESCE(fashion_type, CASE category
    WHEN 'ropa-de-hombre' THEN 'ropa de hombre'
    WHEN 'zapatos-de-hombre' THEN 'calzado de hombre'
    WHEN 'zapatos-de-mujer' THEN 'calzado de mujer'
  END),
  brand = COALESCE(brand, CASE WHEN name ILIKE '%Reebok%' THEN 'Reebok' END),
  condition = COALESCE(condition, CASE WHEN name ILIKE '%Reebok%' THEN 'Como nuevo' END),
  category = 'moda'
WHERE category IN ('ropa-de-hombre', 'zapatos-de-hombre', 'zapatos-de-mujer');

-- A footwear listing was historically filed under Deportes; move only that
-- verified shoe listing to Moda. Other sports equipment stays under Hogar.
UPDATE public.products
SET
  category = 'moda',
  subcategory = 'Calzado deportivo',
  fashion_type = COALESCE(fashion_type, 'calzado deportivo'),
  brand = COALESCE(brand, 'Under Armour'),
  condition = COALESCE(condition, 'Como nuevo')
WHERE category = 'deportes'
  AND name ILIKE '%Charged Bandit Trail 3%';

-- Collapse the remaining legacy category keys into the three store sections.
UPDATE public.products
SET
  subcategory = COALESCE(subcategory, CASE category
    WHEN 'camping' THEN 'Camping'
    WHEN 'deportes' THEN 'Deportes'
    WHEN 'electrodomesticos' THEN 'Electrodomésticos'
    WHEN 'estaciones-de-energia' THEN 'Estaciones de energía'
    WHEN 'higiene-personal' THEN 'Higiene personal'
    WHEN 'utiles-del-hogar' THEN 'Útiles del hogar'
  END),
  category = CASE category
    WHEN 'estaciones-de-energia' THEN 'tecnologia'
    ELSE 'hogar'
  END
WHERE category IN (
  'camping', 'deportes', 'electrodomesticos',
  'estaciones-de-energia', 'higiene-personal', 'utiles-del-hogar'
);

-- Persist all existing Moda types plus the legacy clothing/shoe choices as
-- inactive category records. Admins can manage these; public section queries
-- only return active categories.
WITH source_types(label) AS (
  SELECT DISTINCT fashion_type
  FROM public.products
  WHERE category = 'moda' AND fashion_type IS NOT NULL
  UNION
  SELECT unnest(ARRAY[
    'ropa', 'calzado', 'accesorio', 'ropa de hombre',
    'calzado de hombre', 'calzado de mujer', 'calzado deportivo'
  ]::text[])
),
type_keys AS (
  SELECT
    label,
    'tipo-moda-' || left(
      regexp_replace(
        translate(lower(label), 'áéíóúüñ', 'aeiouun'),
        '[^a-z0-9]+',
        '-',
        'g'
      ),
      22
    ) AS key
  FROM source_types
)
INSERT INTO public.categories (key, label, emoji, active)
SELECT key, initcap(label), '👕', false
FROM type_keys
ON CONFLICT (key) DO UPDATE
SET label = EXCLUDED.label, active = false;

-- Only the three store sections remain active in the public category selector.
UPDATE public.categories
SET active = (key IN ('tecnologia', 'moda', 'hogar'))
WHERE key IN (SELECT key FROM public.categories);

    )
  );

-- Promote the encoded manual-fashion metadata into first-class product columns.
WITH marked AS (
  SELECT
    id,
    convert_from(
      decode((regexp_match(description, '<!--rx-manual-fashion:v1:([A-Za-z0-9+/=]+)-->'))[1], 'base64'),
      'UTF8'
    )::jsonb AS metadata
  FROM public.products
  WHERE description ~ '<!--rx-manual-fashion:v1:[A-Za-z0-9+/=]+-->'
)
UPDATE public.products AS product
SET
  fashion_type = COALESCE(NULLIF(product.fashion_type, ''), marked.metadata->>'fashionType'),
  brand = COALESCE(NULLIF(product.brand, ''), NULLIF(marked.metadata->>'brand', '')),
  condition = COALESCE(NULLIF(product.condition, ''), marked.metadata->>'condition'),
  description = regexp_replace(
    product.description,
    E'\\n*<!--rx-manual-fashion:v1:[A-Za-z0-9+/=]+-->\\s*$',
    '',
    ''
  )
FROM marked
WHERE product.id = marked.id;

-- The legacy men's/women's clothing categories become Moda article types.
UPDATE public.products
SET
  subcategory = COALESCE(subcategory, CASE category
    WHEN 'ropa-de-hombre' THEN 'Ropa de hombre'
    WHEN 'zapatos-de-hombre' THEN 'Calzado de hombre'
    WHEN 'zapatos-de-mujer' THEN 'Calzado de mujer'
  END),
  fashion_type = COALESCE(fashion_type, CASE category
    WHEN 'ropa-de-hombre' THEN 'ropa de hombre'
    WHEN 'zapatos-de-hombre' THEN 'calzado de hombre'
    WHEN 'zapatos-de-mujer' THEN 'calzado de mujer'
  END),
  brand = COALESCE(brand, CASE WHEN name ILIKE '%Reebok%' THEN 'Reebok' END),
  condition = COALESCE(condition, CASE WHEN name ILIKE '%Reebok%' THEN 'Como nuevo' END),
  category = 'moda'
WHERE category IN ('ropa-de-hombre', 'zapatos-de-hombre', 'zapatos-de-mujer');

-- A footwear listing was historically filed under Deportes; move only that
-- verified shoe listing to Moda. Other sports equipment stays under Hogar.
UPDATE public.products
SET
  category = 'moda',
  subcategory = 'Calzado deportivo',
  fashion_type = COALESCE(fashion_type, 'calzado deportivo'),
  brand = COALESCE(brand, 'Under Armour'),
  condition = COALESCE(condition, 'Como nuevo')
WHERE category = 'deportes'
  AND name ILIKE '%Charged Bandit Trail 3%';

-- Collapse the remaining legacy category keys into the three store sections.
UPDATE public.products
SET
  subcategory = COALESCE(subcategory, CASE category
    WHEN 'camping' THEN 'Camping'
    WHEN 'deportes' THEN 'Deportes'
    WHEN 'electrodomesticos' THEN 'Electrodomésticos'
    WHEN 'estaciones-de-energia' THEN 'Estaciones de energía'
    WHEN 'higiene-personal' THEN 'Higiene personal'
    WHEN 'utiles-del-hogar' THEN 'Útiles del hogar'
  END),
  category = CASE category
    WHEN 'estaciones-de-energia' THEN 'tecnologia'
    ELSE 'hogar'
  END
WHERE category IN (
  'camping', 'deportes', 'electrodomesticos',
  'estaciones-de-energia', 'higiene-personal', 'utiles-del-hogar'
);

-- Persist all existing Moda types plus the legacy clothing/shoe choices as
-- inactive category records. Admins can manage these; public section queries
-- only return active categories.
WITH source_types(label) AS (
  SELECT DISTINCT fashion_type
  FROM public.products
  WHERE category = 'moda' AND fashion_type IS NOT NULL
  UNION
  SELECT unnest(ARRAY[
    'ropa', 'calzado', 'accesorio', 'ropa de hombre',
    'calzado de hombre', 'calzado de mujer', 'calzado deportivo'
  ]::text[])
),
type_keys AS (
  SELECT
    label,
    'tipo-moda-' || left(
      regexp_replace(
        translate(lower(label), 'áéíóúüñ', 'aeiouun'),
        '[^a-z0-9]+',
        '-',
        'g'
      ),
      22
    ) AS key
  FROM source_types
)
INSERT INTO public.categories (key, label, emoji, active)
SELECT key, initcap(label), '👕', false
FROM type_keys
ON CONFLICT (key) DO UPDATE
SET label = EXCLUDED.label, active = false;

-- Only the three store sections remain active in the public category selector.
UPDATE public.categories
SET active = (key IN ('tecnologia', 'moda', 'hogar'))
WHERE key IN (SELECT key FROM public.categories);

-- Promote the encoded manual-fashion metadata into first-class product columns.
WITH marked AS (
  SELECT
    id,
    convert_from(
      decode((regexp_match(description, '<!--rx-manual-fashion:v1:([A-Za-z0-9+/=]+)-->'))[1], 'base64'),
      'UTF8'
    )::jsonb AS metadata
  FROM public.products
  WHERE description ~ '<!--rx-manual-fashion:v1:[A-Za-z0-9+/=]+-->'
)
UPDATE public.products AS product
SET
  fashion_type = COALESCE(NULLIF(product.fashion_type, ''), marked.metadata->>'fashionType'),
  brand = COALESCE(NULLIF(product.brand, ''), NULLIF(marked.metadata->>'brand', '')),
  condition = COALESCE(NULLIF(product.condition, ''), marked.metadata->>'condition'),
  description = regexp_replace(
    product.description,
    E'\\n*<!--rx-manual-fashion:v1:[A-Za-z0-9+/=]+-->\\s*$',
    '',
    ''
  )
FROM marked
WHERE product.id = marked.id;

-- The legacy men's/women's clothing categories become Moda article types.
UPDATE public.products
SET
  subcategory = COALESCE(subcategory, CASE category
    WHEN 'ropa-de-hombre' THEN 'Ropa de hombre'
    WHEN 'zapatos-de-hombre' THEN 'Calzado de hombre'
    WHEN 'zapatos-de-mujer' THEN 'Calzado de mujer'
  END),
  fashion_type = COALESCE(fashion_type, CASE category
    WHEN 'ropa-de-hombre' THEN 'ropa de hombre'
    WHEN 'zapatos-de-hombre' THEN 'calzado de hombre'
    WHEN 'zapatos-de-mujer' THEN 'calzado de mujer'
  END),
  brand = COALESCE(brand, CASE WHEN name ILIKE '%Reebok%' THEN 'Reebok' END),
  condition = COALESCE(condition, CASE WHEN name ILIKE '%Reebok%' THEN 'Como nuevo' END),
  category = 'moda'
WHERE category IN ('ropa-de-hombre', 'zapatos-de-hombre', 'zapatos-de-mujer');

-- A footwear listing was historically filed under Deportes; move only that
-- verified shoe listing to Moda. Other sports equipment stays under Hogar.
UPDATE public.products
SET
  category = 'moda',
  subcategory = 'Calzado deportivo',
  fashion_type = COALESCE(fashion_type, 'calzado deportivo'),
  brand = COALESCE(brand, 'Under Armour'),
  condition = COALESCE(condition, 'Como nuevo')
WHERE category = 'deportes'
  AND name ILIKE '%Charged Bandit Trail 3%';

-- Collapse the remaining legacy category keys into the three store sections.
UPDATE public.products
SET
  subcategory = COALESCE(subcategory, CASE category
    WHEN 'camping' THEN 'Camping'
    WHEN 'deportes' THEN 'Deportes'
    WHEN 'electrodomesticos' THEN 'Electrodomésticos'
    WHEN 'estaciones-de-energia' THEN 'Estaciones de energía'
    WHEN 'higiene-personal' THEN 'Higiene personal'
    WHEN 'utiles-del-hogar' THEN 'Útiles del hogar'
  END),
  category = CASE category
    WHEN 'estaciones-de-energia' THEN 'tecnologia'
    ELSE 'hogar'
  END
WHERE category IN (
  'camping', 'deportes', 'electrodomesticos',
  'estaciones-de-energia', 'higiene-personal', 'utiles-del-hogar'
);

-- Persist all existing Moda types plus the legacy clothing/shoe choices as
-- inactive category records. Admins can manage these; public section queries
-- only return active categories.
WITH source_types(label) AS (
  SELECT DISTINCT fashion_type
  FROM public.products
  WHERE category = 'moda' AND fashion_type IS NOT NULL
  UNION
  SELECT unnest(ARRAY[
    'ropa', 'calzado', 'accesorio', 'ropa de hombre',
    'calzado de hombre', 'calzado de mujer', 'calzado deportivo'
  ]::text[])
),
type_keys AS (
  SELECT
    label,
    'tipo-moda-' || left(
      regexp_replace(
        translate(lower(label), 'áéíóúüñ', 'aeiouun'),
        '[^a-z0-9]+',
        '-',
        'g'
      ),
      22
    ) AS key
  FROM source_types
)
INSERT INTO public.categories (key, label, emoji, active)
SELECT key, initcap(label), '👕', false
FROM type_keys
ON CONFLICT (key) DO UPDATE
SET label = EXCLUDED.label, active = false;

-- Only the three store sections remain active in the public category selector.
UPDATE public.categories
SET active = (key IN ('tecnologia', 'moda', 'hogar'))
WHERE key IN (SELECT key FROM public.categories);

    )
  );

-- Promote the encoded manual-fashion metadata into first-class product columns.
WITH marked AS (
  SELECT
    id,
    convert_from(
      decode((regexp_match(description, '<!--rx-manual-fashion:v1:([A-Za-z0-9+/=]+)-->'))[1], 'base64'),
      'UTF8'
    )::jsonb AS metadata
  FROM public.products
  WHERE description ~ '<!--rx-manual-fashion:v1:[A-Za-z0-9+/=]+-->'
)
UPDATE public.products AS product
SET
  fashion_type = COALESCE(NULLIF(product.fashion_type, ''), marked.metadata->>'fashionType'),
  brand = COALESCE(NULLIF(product.brand, ''), NULLIF(marked.metadata->>'brand', '')),
  condition = COALESCE(NULLIF(product.condition, ''), marked.metadata->>'condition'),
  description = regexp_replace(
    product.description,
    E'\\n*<!--rx-manual-fashion:v1:[A-Za-z0-9+/=]+-->\\s*$',
    '',
    ''
  )
FROM marked
WHERE product.id = marked.id;

-- The legacy men's/women's clothing categories become Moda article types.
UPDATE public.products
SET
  subcategory = COALESCE(subcategory, CASE category
    WHEN 'ropa-de-hombre' THEN 'Ropa de hombre'
    WHEN 'zapatos-de-hombre' THEN 'Calzado de hombre'
    WHEN 'zapatos-de-mujer' THEN 'Calzado de mujer'
  END),
  fashion_type = COALESCE(fashion_type, CASE category
    WHEN 'ropa-de-hombre' THEN 'ropa de hombre'
    WHEN 'zapatos-de-hombre' THEN 'calzado de hombre'
    WHEN 'zapatos-de-mujer' THEN 'calzado de mujer'
  END),
  brand = COALESCE(brand, CASE WHEN name ILIKE '%Reebok%' THEN 'Reebok' END),
  condition = COALESCE(condition, CASE WHEN name ILIKE '%Reebok%' THEN 'Como nuevo' END),
  category = 'moda'
WHERE category IN ('ropa-de-hombre', 'zapatos-de-hombre', 'zapatos-de-mujer');

-- A footwear listing was historically filed under Deportes; move only that
-- verified shoe listing to Moda. Other sports equipment stays under Hogar.
UPDATE public.products
SET
  category = 'moda',
  subcategory = 'Calzado deportivo',
  fashion_type = COALESCE(fashion_type, 'calzado deportivo'),
  brand = COALESCE(brand, 'Under Armour'),
  condition = COALESCE(condition, 'Como nuevo')
WHERE category = 'deportes'
  AND name ILIKE '%Charged Bandit Trail 3%';

-- Collapse the remaining legacy category keys into the three store sections.
UPDATE public.products
SET
  subcategory = COALESCE(subcategory, CASE category
    WHEN 'camping' THEN 'Camping'
    WHEN 'deportes' THEN 'Deportes'
    WHEN 'electrodomesticos' THEN 'Electrodomésticos'
    WHEN 'estaciones-de-energia' THEN 'Estaciones de energía'
    WHEN 'higiene-personal' THEN 'Higiene personal'
    WHEN 'utiles-del-hogar' THEN 'Útiles del hogar'
  END),
  category = CASE category
    WHEN 'estaciones-de-energia' THEN 'tecnologia'
    ELSE 'hogar'
  END
WHERE category IN (
  'camping', 'deportes', 'electrodomesticos',
  'estaciones-de-energia', 'higiene-personal', 'utiles-del-hogar'
);

-- Persist all existing Moda types plus the legacy clothing/shoe choices as
-- inactive category records. Admins can manage these; public section queries
-- only return active categories.
WITH source_types(label) AS (
  SELECT DISTINCT fashion_type
  FROM public.products
  WHERE category = 'moda' AND fashion_type IS NOT NULL
  UNION
  SELECT unnest(ARRAY[
    'ropa', 'calzado', 'accesorio', 'ropa de hombre',
    'calzado de hombre', 'calzado de mujer', 'calzado deportivo'
  ]::text[])
),
type_keys AS (
  SELECT
    label,
    'tipo-moda-' || left(
      regexp_replace(
        translate(lower(label), 'áéíóúüñ', 'aeiouun'),
        '[^a-z0-9]+',
        '-',
        'g'
      ),
      22
    ) AS key
  FROM source_types
)
INSERT INTO public.categories (key, label, emoji, active)
SELECT key, initcap(label), '👕', false
FROM type_keys
ON CONFLICT (key) DO UPDATE
SET label = EXCLUDED.label, active = false;

-- Only the three store sections remain active in the public category selector.
UPDATE public.categories
SET active = (key IN ('tecnologia', 'moda', 'hogar'))
WHERE key IN (SELECT key FROM public.categories);

    )
  );

-- Promote the encoded manual-fashion metadata into first-class product columns.
WITH marked AS (
  SELECT
    id,
    convert_from(
      decode((regexp_match(description, '<!--rx-manual-fashion:v1:([A-Za-z0-9+/=]+)-->'))[1], 'base64'),
      'UTF8'
    )::jsonb AS metadata
  FROM public.products
  WHERE description ~ '<!--rx-manual-fashion:v1:[A-Za-z0-9+/=]+-->'
)
UPDATE public.products AS product
SET
  fashion_type = COALESCE(NULLIF(product.fashion_type, ''), marked.metadata->>'fashionType'),
  brand = COALESCE(NULLIF(product.brand, ''), NULLIF(marked.metadata->>'brand', '')),
  condition = COALESCE(NULLIF(product.condition, ''), marked.metadata->>'condition'),
  description = regexp_replace(
    product.description,
    E'\\n*<!--rx-manual-fashion:v1:[A-Za-z0-9+/=]+-->\\s*$',
    '',
    ''
  )
FROM marked
WHERE product.id = marked.id;

-- The legacy men's/women's clothing categories become Moda article types.
UPDATE public.products
SET
  subcategory = COALESCE(subcategory, CASE category
    WHEN 'ropa-de-hombre' THEN 'Ropa de hombre'
    WHEN 'zapatos-de-hombre' THEN 'Calzado de hombre'
    WHEN 'zapatos-de-mujer' THEN 'Calzado de mujer'
  END),
  fashion_type = COALESCE(fashion_type, CASE category
    WHEN 'ropa-de-hombre' THEN 'ropa de hombre'
    WHEN 'zapatos-de-hombre' THEN 'calzado de hombre'
    WHEN 'zapatos-de-mujer' THEN 'calzado de mujer'
  END),
  brand = COALESCE(brand, CASE WHEN name ILIKE '%Reebok%' THEN 'Reebok' END),
  condition = COALESCE(condition, CASE WHEN name ILIKE '%Reebok%' THEN 'Como nuevo' END),
  category = 'moda'
WHERE category IN ('ropa-de-hombre', 'zapatos-de-hombre', 'zapatos-de-mujer');

-- A footwear listing was historically filed under Deportes; move only that
-- verified shoe listing to Moda. Other sports equipment stays under Hogar.
UPDATE public.products
SET
  category = 'moda',
  subcategory = 'Calzado deportivo',
  fashion_type = COALESCE(fashion_type, 'calzado deportivo'),
  brand = COALESCE(brand, 'Under Armour'),
  condition = COALESCE(condition, 'Como nuevo')
WHERE category = 'deportes'
  AND name ILIKE '%Charged Bandit Trail 3%';

-- Collapse the remaining legacy category keys into the three store sections.
UPDATE public.products
SET
  subcategory = COALESCE(subcategory, CASE category
    WHEN 'camping' THEN 'Camping'
    WHEN 'deportes' THEN 'Deportes'
    WHEN 'electrodomesticos' THEN 'Electrodomésticos'
    WHEN 'estaciones-de-energia' THEN 'Estaciones de energía'
    WHEN 'higiene-personal' THEN 'Higiene personal'
    WHEN 'utiles-del-hogar' THEN 'Útiles del hogar'
  END),
  category = CASE category
    WHEN 'estaciones-de-energia' THEN 'tecnologia'
    ELSE 'hogar'
  END
WHERE category IN (
  'camping', 'deportes', 'electrodomesticos',
  'estaciones-de-energia', 'higiene-personal', 'utiles-del-hogar'
);

-- Persist all existing Moda types plus the legacy clothing/shoe choices as
-- inactive category records. Admins can manage these; public section queries
-- only return active categories.
WITH source_types(label) AS (
  SELECT DISTINCT fashion_type
  FROM public.products
  WHERE category = 'moda' AND fashion_type IS NOT NULL
  UNION
  SELECT unnest(ARRAY[
    'ropa', 'calzado', 'accesorio', 'ropa de hombre',
    'calzado de hombre', 'calzado de mujer', 'calzado deportivo'
  ]::text[])
),
type_keys AS (
  SELECT
    label,
    'tipo-moda-' || left(
      regexp_replace(
        translate(lower(label), 'áéíóúüñ', 'aeiouun'),
        '[^a-z0-9]+',
        '-',
        'g'
      ),
      22
    ) AS key
  FROM source_types
)
INSERT INTO public.categories (key, label, emoji, active)
SELECT key, initcap(label), '👕', false
FROM type_keys
ON CONFLICT (key) DO UPDATE
SET label = EXCLUDED.label, active = false;

-- Only the three store sections remain active in the public category selector.
UPDATE public.categories
SET active = (key IN ('tecnologia', 'moda', 'hogar'))
WHERE key IN (SELECT key FROM public.categories);

    )
  );

-- Promote the encoded manual-fashion metadata into first-class product columns.
WITH marked AS (
  SELECT
    id,
    convert_from(
      decode((regexp_match(description, '<!--rx-manual-fashion:v1:([A-Za-z0-9+/=]+)-->'))[1], 'base64'),
      'UTF8'
    )::jsonb AS metadata
  FROM public.products
  WHERE description ~ '<!--rx-manual-fashion:v1:[A-Za-z0-9+/=]+-->'
)
UPDATE public.products AS product
SET
  fashion_type = COALESCE(NULLIF(product.fashion_type, ''), marked.metadata->>'fashionType'),
  brand = COALESCE(NULLIF(product.brand, ''), NULLIF(marked.metadata->>'brand', '')),
  condition = COALESCE(NULLIF(product.condition, ''), marked.metadata->>'condition'),
  description = regexp_replace(
    product.description,
    E'\\n*<!--rx-manual-fashion:v1:[A-Za-z0-9+/=]+-->\\s*$',
    '',
    ''
  )
FROM marked
WHERE product.id = marked.id;

-- The legacy men's/women's clothing categories become Moda article types.
UPDATE public.products
SET
  subcategory = COALESCE(subcategory, CASE category
    WHEN 'ropa-de-hombre' THEN 'Ropa de hombre'
    WHEN 'zapatos-de-hombre' THEN 'Calzado de hombre'
    WHEN 'zapatos-de-mujer' THEN 'Calzado de mujer'
  END),
  fashion_type = COALESCE(fashion_type, CASE category
    WHEN 'ropa-de-hombre' THEN 'ropa de hombre'
    WHEN 'zapatos-de-hombre' THEN 'calzado de hombre'
    WHEN 'zapatos-de-mujer' THEN 'calzado de mujer'
  END),
  brand = COALESCE(brand, CASE WHEN name ILIKE '%Reebok%' THEN 'Reebok' END),
  condition = COALESCE(condition, CASE WHEN name ILIKE '%Reebok%' THEN 'Como nuevo' END),
  category = 'moda'
WHERE category IN ('ropa-de-hombre', 'zapatos-de-hombre', 'zapatos-de-mujer');

-- A footwear listing was historically filed under Deportes; move only that
-- verified shoe listing to Moda. Other sports equipment stays under Hogar.
UPDATE public.products
SET
  category = 'moda',
  subcategory = 'Calzado deportivo',
  fashion_type = COALESCE(fashion_type, 'calzado deportivo'),
  brand = COALESCE(brand, 'Under Armour'),
  condition = COALESCE(condition, 'Como nuevo')
WHERE category = 'deportes'
  AND name ILIKE '%Charged Bandit Trail 3%';

-- Collapse the remaining legacy category keys into the three store sections.
UPDATE public.products
SET
  subcategory = COALESCE(subcategory, CASE category
    WHEN 'camping' THEN 'Camping'
    WHEN 'deportes' THEN 'Deportes'
    WHEN 'electrodomesticos' THEN 'Electrodomésticos'
    WHEN 'estaciones-de-energia' THEN 'Estaciones de energía'
    WHEN 'higiene-personal' THEN 'Higiene personal'
    WHEN 'utiles-del-hogar' THEN 'Útiles del hogar'
  END),
  category = CASE category
    WHEN 'estaciones-de-energia' THEN 'tecnologia'
    ELSE 'hogar'
  END
WHERE category IN (
  'camping', 'deportes', 'electrodomesticos',
  'estaciones-de-energia', 'higiene-personal', 'utiles-del-hogar'
);

-- Persist all existing Moda types plus the legacy clothing/shoe choices as
-- inactive category records. Admins can manage these; public section queries
-- only return active categories.
WITH source_types(label) AS (
  SELECT DISTINCT fashion_type
  FROM public.products
  WHERE category = 'moda' AND fashion_type IS NOT NULL
  UNION
  SELECT unnest(ARRAY[
    'ropa', 'calzado', 'accesorio', 'ropa de hombre',
    'calzado de hombre', 'calzado de mujer', 'calzado deportivo'
  ]::text[])
),
type_keys AS (
  SELECT
    label,
    'tipo-moda-' || left(
      regexp_replace(
        translate(lower(label), 'áéíóúüñ', 'aeiouun'),
        '[^a-z0-9]+',
        '-',
        'g'
      ),
      22
    ) AS key
  FROM source_types
)
INSERT INTO public.categories (key, label, emoji, active)
SELECT key, initcap(label), '👕', false
FROM type_keys
ON CONFLICT (key) DO UPDATE
SET label = EXCLUDED.label, active = false;

-- Only the three store sections remain active in the public category selector.
UPDATE public.categories
SET active = (key IN ('tecnologia', 'moda', 'hogar'))
WHERE key IN (SELECT key FROM public.categories);

-- Promote the encoded manual-fashion metadata into first-class product columns.
WITH marked AS (
  SELECT
    id,
    convert_from(
      decode((regexp_match(description, '<!--rx-manual-fashion:v1:([A-Za-z0-9+/=]+)-->'))[1], 'base64'),
      'UTF8'
    )::jsonb AS metadata
  FROM public.products
  WHERE description ~ '<!--rx-manual-fashion:v1:[A-Za-z0-9+/=]+-->'
)
UPDATE public.products AS product
SET
  fashion_type = COALESCE(NULLIF(product.fashion_type, ''), marked.metadata->>'fashionType'),
  brand = COALESCE(NULLIF(product.brand, ''), NULLIF(marked.metadata->>'brand', '')),
  condition = COALESCE(NULLIF(product.condition, ''), marked.metadata->>'condition'),
  description = regexp_replace(
    product.description,
    E'\\n*<!--rx-manual-fashion:v1:[A-Za-z0-9+/=]+-->\\s*$',
    '',
    ''
  )
FROM marked
WHERE product.id = marked.id;

-- The legacy men's/women's clothing categories become Moda article types.
UPDATE public.products
SET
  subcategory = COALESCE(subcategory, CASE category
    WHEN 'ropa-de-hombre' THEN 'Ropa de hombre'
    WHEN 'zapatos-de-hombre' THEN 'Calzado de hombre'
    WHEN 'zapatos-de-mujer' THEN 'Calzado de mujer'
  END),
  fashion_type = COALESCE(fashion_type, CASE category
    WHEN 'ropa-de-hombre' THEN 'ropa de hombre'
    WHEN 'zapatos-de-hombre' THEN 'calzado de hombre'
    WHEN 'zapatos-de-mujer' THEN 'calzado de mujer'
  END),
  brand = COALESCE(brand, CASE WHEN name ILIKE '%Reebok%' THEN 'Reebok' END),
  condition = COALESCE(condition, CASE WHEN name ILIKE '%Reebok%' THEN 'Como nuevo' END),
  category = 'moda'
WHERE category IN ('ropa-de-hombre', 'zapatos-de-hombre', 'zapatos-de-mujer');

-- A footwear listing was historically filed under Deportes; move only that
-- verified shoe listing to Moda. Other sports equipment stays under Hogar.
UPDATE public.products
SET
  category = 'moda',
  subcategory = 'Calzado deportivo',
  fashion_type = COALESCE(fashion_type, 'calzado deportivo'),
  brand = COALESCE(brand, 'Under Armour'),
  condition = COALESCE(condition, 'Como nuevo')
WHERE category = 'deportes'
  AND name ILIKE '%Charged Bandit Trail 3%';

-- Collapse the remaining legacy category keys into the three store sections.
UPDATE public.products
SET
  subcategory = COALESCE(subcategory, CASE category
    WHEN 'camping' THEN 'Camping'
    WHEN 'deportes' THEN 'Deportes'
    WHEN 'electrodomesticos' THEN 'Electrodomésticos'
    WHEN 'estaciones-de-energia' THEN 'Estaciones de energía'
    WHEN 'higiene-personal' THEN 'Higiene personal'
    WHEN 'utiles-del-hogar' THEN 'Útiles del hogar'
  END),
  category = CASE category
    WHEN 'estaciones-de-energia' THEN 'tecnologia'
    ELSE 'hogar'
  END
WHERE category IN (
  'camping', 'deportes', 'electrodomesticos',
  'estaciones-de-energia', 'higiene-personal', 'utiles-del-hogar'
);

-- Persist all existing Moda types plus the legacy clothing/shoe choices as
-- inactive category records. Admins can manage these; public section queries
-- only return active categories.
WITH source_types(label) AS (
  SELECT DISTINCT fashion_type
  FROM public.products
  WHERE category = 'moda' AND fashion_type IS NOT NULL
  UNION
  SELECT unnest(ARRAY[
    'ropa', 'calzado', 'accesorio', 'ropa de hombre',
    'calzado de hombre', 'calzado de mujer', 'calzado deportivo'
  ]::text[])
),
type_keys AS (
  SELECT
    label,
    'tipo-moda-' || left(
      regexp_replace(
        translate(lower(label), 'áéíóúüñ', 'aeiouun'),
        '[^a-z0-9]+',
        '-',
        'g'
      ),
      22
    ) AS key
  FROM source_types
)
INSERT INTO public.categories (key, label, emoji, active)
SELECT key, initcap(label), '👕', false
FROM type_keys
ON CONFLICT (key) DO UPDATE
SET label = EXCLUDED.label, active = false;

-- Only the three store sections remain active in the public category selector.
UPDATE public.categories
SET active = (key IN ('tecnologia', 'moda', 'hogar'))
WHERE key IN (SELECT key FROM public.categories);

    )
  );

-- Promote the encoded manual-fashion metadata into first-class product columns.
WITH marked AS (
  SELECT
    id,
    convert_from(
      decode((regexp_match(description, '<!--rx-manual-fashion:v1:([A-Za-z0-9+/=]+)-->'))[1], 'base64'),
      'UTF8'
    )::jsonb AS metadata
  FROM public.products
  WHERE description ~ '<!--rx-manual-fashion:v1:[A-Za-z0-9+/=]+-->'
)
UPDATE public.products AS product
SET
  fashion_type = COALESCE(NULLIF(product.fashion_type, ''), marked.metadata->>'fashionType'),
  brand = COALESCE(NULLIF(product.brand, ''), NULLIF(marked.metadata->>'brand', '')),
  condition = COALESCE(NULLIF(product.condition, ''), marked.metadata->>'condition'),
  description = regexp_replace(
    product.description,
    E'\\n*<!--rx-manual-fashion:v1:[A-Za-z0-9+/=]+-->\\s*$',
    '',
    ''
  )
FROM marked
WHERE product.id = marked.id;

-- The legacy men's/women's clothing categories become Moda article types.
UPDATE public.products
SET
  subcategory = COALESCE(subcategory, CASE category
    WHEN 'ropa-de-hombre' THEN 'Ropa de hombre'
    WHEN 'zapatos-de-hombre' THEN 'Calzado de hombre'
    WHEN 'zapatos-de-mujer' THEN 'Calzado de mujer'
  END),
  fashion_type = COALESCE(fashion_type, CASE category
    WHEN 'ropa-de-hombre' THEN 'ropa de hombre'
    WHEN 'zapatos-de-hombre' THEN 'calzado de hombre'
    WHEN 'zapatos-de-mujer' THEN 'calzado de mujer'
  END),
  brand = COALESCE(brand, CASE WHEN name ILIKE '%Reebok%' THEN 'Reebok' END),
  condition = COALESCE(condition, CASE WHEN name ILIKE '%Reebok%' THEN 'Como nuevo' END),
  category = 'moda'
WHERE category IN ('ropa-de-hombre', 'zapatos-de-hombre', 'zapatos-de-mujer');

-- A footwear listing was historically filed under Deportes; move only that
-- verified shoe listing to Moda. Other sports equipment stays under Hogar.
UPDATE public.products
SET
  category = 'moda',
  subcategory = 'Calzado deportivo',
  fashion_type = COALESCE(fashion_type, 'calzado deportivo'),
  brand = COALESCE(brand, 'Under Armour'),
  condition = COALESCE(condition, 'Como nuevo')
WHERE category = 'deportes'
  AND name ILIKE '%Charged Bandit Trail 3%';

-- Collapse the remaining legacy category keys into the three store sections.
UPDATE public.products
SET
  subcategory = COALESCE(subcategory, CASE category
    WHEN 'camping' THEN 'Camping'
    WHEN 'deportes' THEN 'Deportes'
    WHEN 'electrodomesticos' THEN 'Electrodomésticos'
    WHEN 'estaciones-de-energia' THEN 'Estaciones de energía'
    WHEN 'higiene-personal' THEN 'Higiene personal'
    WHEN 'utiles-del-hogar' THEN 'Útiles del hogar'
  END),
  category = CASE category
    WHEN 'estaciones-de-energia' THEN 'tecnologia'
    ELSE 'hogar'
  END
WHERE category IN (
  'camping', 'deportes', 'electrodomesticos',
  'estaciones-de-energia', 'higiene-personal', 'utiles-del-hogar'
);

-- Persist all existing Moda types plus the legacy clothing/shoe choices as
-- inactive category records. Admins can manage these; public section queries
-- only return active categories.
WITH source_types(label) AS (
  SELECT DISTINCT fashion_type
  FROM public.products
  WHERE category = 'moda' AND fashion_type IS NOT NULL
  UNION
  SELECT unnest(ARRAY[
    'ropa', 'calzado', 'accesorio', 'ropa de hombre',
    'calzado de hombre', 'calzado de mujer', 'calzado deportivo'
  ]::text[])
),
type_keys AS (
  SELECT
    label,
    'tipo-moda-' || left(
      regexp_replace(
        translate(lower(label), 'áéíóúüñ', 'aeiouun'),
        '[^a-z0-9]+',
        '-',
        'g'
      ),
      22
    ) AS key
  FROM source_types
)
INSERT INTO public.categories (key, label, emoji, active)
SELECT key, initcap(label), '👕', false
FROM type_keys
ON CONFLICT (key) DO UPDATE
SET label = EXCLUDED.label, active = false;

-- Only the three store sections remain active in the public category selector.
UPDATE public.categories
SET active = (key IN ('tecnologia', 'moda', 'hogar'))
WHERE key IN (SELECT key FROM public.categories);

-- Promote the encoded manual-fashion metadata into first-class product columns.
WITH marked AS (
  SELECT
    id,
    convert_from(
      decode((regexp_match(description, '<!--rx-manual-fashion:v1:([A-Za-z0-9+/=]+)-->'))[1], 'base64'),
      'UTF8'
    )::jsonb AS metadata
  FROM public.products
  WHERE description ~ '<!--rx-manual-fashion:v1:[A-Za-z0-9+/=]+-->'
)
UPDATE public.products AS product
SET
  fashion_type = COALESCE(NULLIF(product.fashion_type, ''), marked.metadata->>'fashionType'),
  brand = COALESCE(NULLIF(product.brand, ''), NULLIF(marked.metadata->>'brand', '')),
  condition = COALESCE(NULLIF(product.condition, ''), marked.metadata->>'condition'),
  description = regexp_replace(
    product.description,
    E'\\n*<!--rx-manual-fashion:v1:[A-Za-z0-9+/=]+-->\\s*$',
    '',
    ''
  )
FROM marked
WHERE product.id = marked.id;

-- The legacy men's/women's clothing categories become Moda article types.
UPDATE public.products
SET
  subcategory = COALESCE(subcategory, CASE category
    WHEN 'ropa-de-hombre' THEN 'Ropa de hombre'
    WHEN 'zapatos-de-hombre' THEN 'Calzado de hombre'
    WHEN 'zapatos-de-mujer' THEN 'Calzado de mujer'
  END),
  fashion_type = COALESCE(fashion_type, CASE category
    WHEN 'ropa-de-hombre' THEN 'ropa de hombre'
    WHEN 'zapatos-de-hombre' THEN 'calzado de hombre'
    WHEN 'zapatos-de-mujer' THEN 'calzado de mujer'
  END),
  brand = COALESCE(brand, CASE WHEN name ILIKE '%Reebok%' THEN 'Reebok' END),
  condition = COALESCE(condition, CASE WHEN name ILIKE '%Reebok%' THEN 'Como nuevo' END),
  category = 'moda'
WHERE category IN ('ropa-de-hombre', 'zapatos-de-hombre', 'zapatos-de-mujer');

-- A footwear listing was historically filed under Deportes; move only that
-- verified shoe listing to Moda. Other sports equipment stays under Hogar.
UPDATE public.products
SET
  category = 'moda',
  subcategory = 'Calzado deportivo',
  fashion_type = COALESCE(fashion_type, 'calzado deportivo'),
  brand = COALESCE(brand, 'Under Armour'),
  condition = COALESCE(condition, 'Como nuevo')
WHERE category = 'deportes'
  AND name ILIKE '%Charged Bandit Trail 3%';

-- Collapse the remaining legacy category keys into the three store sections.
UPDATE public.products
SET
  subcategory = COALESCE(subcategory, CASE category
    WHEN 'camping' THEN 'Camping'
    WHEN 'deportes' THEN 'Deportes'
    WHEN 'electrodomesticos' THEN 'Electrodomésticos'
    WHEN 'estaciones-de-energia' THEN 'Estaciones de energía'
    WHEN 'higiene-personal' THEN 'Higiene personal'
    WHEN 'utiles-del-hogar' THEN 'Útiles del hogar'
  END),
  category = CASE category
    WHEN 'estaciones-de-energia' THEN 'tecnologia'
    ELSE 'hogar'
  END
WHERE category IN (
  'camping', 'deportes', 'electrodomesticos',
  'estaciones-de-energia', 'higiene-personal', 'utiles-del-hogar'
);

-- Persist all existing Moda types plus the legacy clothing/shoe choices as
-- inactive category records. Admins can manage these; public section queries
-- only return active categories.
WITH source_types(label) AS (
  SELECT DISTINCT fashion_type
  FROM public.products
  WHERE category = 'moda' AND fashion_type IS NOT NULL
  UNION
  SELECT unnest(ARRAY[
    'ropa', 'calzado', 'accesorio', 'ropa de hombre',
    'calzado de hombre', 'calzado de mujer', 'calzado deportivo'
  ]::text[])
),
type_keys AS (
  SELECT
    label,
    'tipo-moda-' || left(
      regexp_replace(
        translate(lower(label), 'áéíóúüñ', 'aeiouun'),
        '[^a-z0-9]+',
        '-',
        'g'
      ),
      22
    ) AS key
  FROM source_types
)
INSERT INTO public.categories (key, label, emoji, active)
SELECT key, initcap(label), '👕', false
FROM type_keys
ON CONFLICT (key) DO UPDATE
SET label = EXCLUDED.label, active = false;

-- Only the three store sections remain active in the public category selector.
UPDATE public.categories
SET active = (key IN ('tecnologia', 'moda', 'hogar'))
WHERE key IN (SELECT key FROM public.categories);

    )
  );

-- Promote the encoded manual-fashion metadata into first-class product columns.
WITH marked AS (
  SELECT
    id,
    convert_from(
      decode((regexp_match(description, '<!--rx-manual-fashion:v1:([A-Za-z0-9+/=]+)-->'))[1], 'base64'),
      'UTF8'
    )::jsonb AS metadata
  FROM public.products
  WHERE description ~ '<!--rx-manual-fashion:v1:[A-Za-z0-9+/=]+-->'
)
UPDATE public.products AS product
SET
  fashion_type = COALESCE(NULLIF(product.fashion_type, ''), marked.metadata->>'fashionType'),
  brand = COALESCE(NULLIF(product.brand, ''), NULLIF(marked.metadata->>'brand', '')),
  condition = COALESCE(NULLIF(product.condition, ''), marked.metadata->>'condition'),
  description = regexp_replace(
    product.description,
    E'\\n*<!--rx-manual-fashion:v1:[A-Za-z0-9+/=]+-->\\s*$',
    '',
    ''
  )
FROM marked
WHERE product.id = marked.id;

-- The legacy men's/women's clothing categories become Moda article types.
UPDATE public.products
SET
  subcategory = COALESCE(subcategory, CASE category
    WHEN 'ropa-de-hombre' THEN 'Ropa de hombre'
    WHEN 'zapatos-de-hombre' THEN 'Calzado de hombre'
    WHEN 'zapatos-de-mujer' THEN 'Calzado de mujer'
  END),
  fashion_type = COALESCE(fashion_type, CASE category
    WHEN 'ropa-de-hombre' THEN 'ropa de hombre'
    WHEN 'zapatos-de-hombre' THEN 'calzado de hombre'
    WHEN 'zapatos-de-mujer' THEN 'calzado de mujer'
  END),
  brand = COALESCE(brand, CASE WHEN name ILIKE '%Reebok%' THEN 'Reebok' END),
  condition = COALESCE(condition, CASE WHEN name ILIKE '%Reebok%' THEN 'Como nuevo' END),
  category = 'moda'
WHERE category IN ('ropa-de-hombre', 'zapatos-de-hombre', 'zapatos-de-mujer');

-- A footwear listing was historically filed under Deportes; move only that
-- verified shoe listing to Moda. Other sports equipment stays under Hogar.
UPDATE public.products
SET
  category = 'moda',
  subcategory = 'Calzado deportivo',
  fashion_type = COALESCE(fashion_type, 'calzado deportivo'),
  brand = COALESCE(brand, 'Under Armour'),
  condition = COALESCE(condition, 'Como nuevo')
WHERE category = 'deportes'
  AND name ILIKE '%Charged Bandit Trail 3%';

-- Collapse the remaining legacy category keys into the three store sections.
UPDATE public.products
SET
  subcategory = COALESCE(subcategory, CASE category
    WHEN 'camping' THEN 'Camping'
    WHEN 'deportes' THEN 'Deportes'
    WHEN 'electrodomesticos' THEN 'Electrodomésticos'
    WHEN 'estaciones-de-energia' THEN 'Estaciones de energía'
    WHEN 'higiene-personal' THEN 'Higiene personal'
    WHEN 'utiles-del-hogar' THEN 'Útiles del hogar'
  END),
  category = CASE category
    WHEN 'estaciones-de-energia' THEN 'tecnologia'
    ELSE 'hogar'
  END
WHERE category IN (
  'camping', 'deportes', 'electrodomesticos',
  'estaciones-de-energia', 'higiene-personal', 'utiles-del-hogar'
);

-- Persist all existing Moda types plus the legacy clothing/shoe choices as
-- inactive category records. Admins can manage these; public section queries
-- only return active categories.
WITH source_types(label) AS (
  SELECT DISTINCT fashion_type
  FROM public.products
  WHERE category = 'moda' AND fashion_type IS NOT NULL
  UNION
  SELECT unnest(ARRAY[
    'ropa', 'calzado', 'accesorio', 'ropa de hombre',
    'calzado de hombre', 'calzado de mujer', 'calzado deportivo'
  ]::text[])
),
type_keys AS (
  SELECT
    label,
    'tipo-moda-' || left(
      regexp_replace(
        translate(lower(label), 'áéíóúüñ', 'aeiouun'),
        '[^a-z0-9]+',
        '-',
        'g'
      ),
      22
    ) AS key
  FROM source_types
)
INSERT INTO public.categories (key, label, emoji, active)
SELECT key, initcap(label), '👕', false
FROM type_keys
ON CONFLICT (key) DO UPDATE
SET label = EXCLUDED.label, active = false;

-- Only the three store sections remain active in the public category selector.
UPDATE public.categories
SET active = (key IN ('tecnologia', 'moda', 'hogar'))
WHERE key IN (SELECT key FROM public.categories);

-- Promote the encoded manual-fashion metadata into first-class product columns.
WITH marked AS (
  SELECT
    id,
    convert_from(
      decode((regexp_match(description, '<!--rx-manual-fashion:v1:([A-Za-z0-9+/=]+)-->'))[1], 'base64'),
      'UTF8'
    )::jsonb AS metadata
  FROM public.products
  WHERE description ~ '<!--rx-manual-fashion:v1:[A-Za-z0-9+/=]+-->'
)
UPDATE public.products AS product
SET
  fashion_type = COALESCE(NULLIF(product.fashion_type, ''), marked.metadata->>'fashionType'),
  brand = COALESCE(NULLIF(product.brand, ''), NULLIF(marked.metadata->>'brand', '')),
  condition = COALESCE(NULLIF(product.condition, ''), marked.metadata->>'condition'),
  description = regexp_replace(
    product.description,
    E'\\n*<!--rx-manual-fashion:v1:[A-Za-z0-9+/=]+-->\\s*$',
    '',
    ''
  )
FROM marked
WHERE product.id = marked.id;

-- The legacy men's/women's clothing categories become Moda article types.
UPDATE public.products
SET
  subcategory = COALESCE(subcategory, CASE category
    WHEN 'ropa-de-hombre' THEN 'Ropa de hombre'
    WHEN 'zapatos-de-hombre' THEN 'Calzado de hombre'
    WHEN 'zapatos-de-mujer' THEN 'Calzado de mujer'
  END),
  fashion_type = COALESCE(fashion_type, CASE category
    WHEN 'ropa-de-hombre' THEN 'ropa de hombre'
    WHEN 'zapatos-de-hombre' THEN 'calzado de hombre'
    WHEN 'zapatos-de-mujer' THEN 'calzado de mujer'
  END),
  brand = COALESCE(brand, CASE WHEN name ILIKE '%Reebok%' THEN 'Reebok' END),
  condition = COALESCE(condition, CASE WHEN name ILIKE '%Reebok%' THEN 'Como nuevo' END),
  category = 'moda'
WHERE category IN ('ropa-de-hombre', 'zapatos-de-hombre', 'zapatos-de-mujer');

-- A footwear listing was historically filed under Deportes; move only that
-- verified shoe listing to Moda. Other sports equipment stays under Hogar.
UPDATE public.products
SET
  category = 'moda',
  subcategory = 'Calzado deportivo',
  fashion_type = COALESCE(fashion_type, 'calzado deportivo'),
  brand = COALESCE(brand, 'Under Armour'),
  condition = COALESCE(condition, 'Como nuevo')
WHERE category = 'deportes'
  AND name ILIKE '%Charged Bandit Trail 3%';

-- Collapse the remaining legacy category keys into the three store sections.
UPDATE public.products
SET
  subcategory = COALESCE(subcategory, CASE category
    WHEN 'camping' THEN 'Camping'
    WHEN 'deportes' THEN 'Deportes'
    WHEN 'electrodomesticos' THEN 'Electrodomésticos'
    WHEN 'estaciones-de-energia' THEN 'Estaciones de energía'
    WHEN 'higiene-personal' THEN 'Higiene personal'
    WHEN 'utiles-del-hogar' THEN 'Útiles del hogar'
  END),
  category = CASE category
    WHEN 'estaciones-de-energia' THEN 'tecnologia'
    ELSE 'hogar'
  END
WHERE category IN (
  'camping', 'deportes', 'electrodomesticos',
  'estaciones-de-energia', 'higiene-personal', 'utiles-del-hogar'
);

-- Persist all existing Moda types plus the legacy clothing/shoe choices as
-- inactive category records. Admins can manage these; public section queries
-- only return active categories.
WITH source_types(label) AS (
  SELECT DISTINCT fashion_type
  FROM public.products
  WHERE category = 'moda' AND fashion_type IS NOT NULL
  UNION
  SELECT unnest(ARRAY[
    'ropa', 'calzado', 'accesorio', 'ropa de hombre',
    'calzado de hombre', 'calzado de mujer', 'calzado deportivo'
  ]::text[])
),
type_keys AS (
  SELECT
    label,
    'tipo-moda-' || left(
      regexp_replace(
        translate(lower(label), 'áéíóúüñ', 'aeiouun'),
        '[^a-z0-9]+',
        '-',
        'g'
      ),
      22
    ) AS key
  FROM source_types
)
INSERT INTO public.categories (key, label, emoji, active)
SELECT key, initcap(label), '👕', false
FROM type_keys
ON CONFLICT (key) DO UPDATE
SET label = EXCLUDED.label, active = false;

-- Only the three store sections remain active in the public category selector.
UPDATE public.categories
SET active = (key IN ('tecnologia', 'moda', 'hogar'))
WHERE key IN (SELECT key FROM public.categories);

    )
  );

-- Promote the encoded manual-fashion metadata into first-class product columns.
WITH marked AS (
  SELECT
    id,
    convert_from(
      decode((regexp_match(description, '<!--rx-manual-fashion:v1:([A-Za-z0-9+/=]+)-->'))[1], 'base64'),
      'UTF8'
    )::jsonb AS metadata
  FROM public.products
  WHERE description ~ '<!--rx-manual-fashion:v1:[A-Za-z0-9+/=]+-->'
)
UPDATE public.products AS product
SET
  fashion_type = COALESCE(NULLIF(product.fashion_type, ''), marked.metadata->>'fashionType'),
  brand = COALESCE(NULLIF(product.brand, ''), NULLIF(marked.metadata->>'brand', '')),
  condition = COALESCE(NULLIF(product.condition, ''), marked.metadata->>'condition'),
  description = regexp_replace(
    product.description,
    E'\\n*<!--rx-manual-fashion:v1:[A-Za-z0-9+/=]+-->\\s*$',
    '',
    ''
  )
FROM marked
WHERE product.id = marked.id;

-- The legacy men's/women's clothing categories become Moda article types.
UPDATE public.products
SET
  subcategory = COALESCE(subcategory, CASE category
    WHEN 'ropa-de-hombre' THEN 'Ropa de hombre'
    WHEN 'zapatos-de-hombre' THEN 'Calzado de hombre'
    WHEN 'zapatos-de-mujer' THEN 'Calzado de mujer'
  END),
  fashion_type = COALESCE(fashion_type, CASE category
    WHEN 'ropa-de-hombre' THEN 'ropa de hombre'
    WHEN 'zapatos-de-hombre' THEN 'calzado de hombre'
    WHEN 'zapatos-de-mujer' THEN 'calzado de mujer'
  END),
  brand = COALESCE(brand, CASE WHEN name ILIKE '%Reebok%' THEN 'Reebok' END),
  condition = COALESCE(condition, CASE WHEN name ILIKE '%Reebok%' THEN 'Como nuevo' END),
  category = 'moda'
WHERE category IN ('ropa-de-hombre', 'zapatos-de-hombre', 'zapatos-de-mujer');

-- A footwear listing was historically filed under Deportes; move only that
-- verified shoe listing to Moda. Other sports equipment stays under Hogar.
UPDATE public.products
SET
  category = 'moda',
  subcategory = 'Calzado deportivo',
  fashion_type = COALESCE(fashion_type, 'calzado deportivo'),
  brand = COALESCE(brand, 'Under Armour'),
  condition = COALESCE(condition, 'Como nuevo')
WHERE category = 'deportes'
  AND name ILIKE '%Charged Bandit Trail 3%';

-- Collapse the remaining legacy category keys into the three store sections.
UPDATE public.products
SET
  subcategory = COALESCE(subcategory, CASE category
    WHEN 'camping' THEN 'Camping'
    WHEN 'deportes' THEN 'Deportes'
    WHEN 'electrodomesticos' THEN 'Electrodomésticos'
    WHEN 'estaciones-de-energia' THEN 'Estaciones de energía'
    WHEN 'higiene-personal' THEN 'Higiene personal'
    WHEN 'utiles-del-hogar' THEN 'Útiles del hogar'
  END),
  category = CASE category
    WHEN 'estaciones-de-energia' THEN 'tecnologia'
    ELSE 'hogar'
  END
WHERE category IN (
  'camping', 'deportes', 'electrodomesticos',
  'estaciones-de-energia', 'higiene-personal', 'utiles-del-hogar'
);

-- Persist all existing Moda types plus the legacy clothing/shoe choices as
-- inactive category records. Admins can manage these; public section queries
-- only return active categories.
WITH source_types(label) AS (
  SELECT DISTINCT fashion_type
  FROM public.products
  WHERE category = 'moda' AND fashion_type IS NOT NULL
  UNION
  SELECT unnest(ARRAY[
    'ropa', 'calzado', 'accesorio', 'ropa de hombre',
    'calzado de hombre', 'calzado de mujer', 'calzado deportivo'
  ]::text[])
),
type_keys AS (
  SELECT
    label,
    'tipo-moda-' || left(
      regexp_replace(
        translate(lower(label), 'áéíóúüñ', 'aeiouun'),
        '[^a-z0-9]+',
        '-',
        'g'
      ),
      22
    ) AS key
  FROM source_types
)
INSERT INTO public.categories (key, label, emoji, active)
SELECT key, initcap(label), '👕', false
FROM type_keys
ON CONFLICT (key) DO UPDATE
SET label = EXCLUDED.label, active = false;

-- Only the three store sections remain active in the public category selector.
UPDATE public.categories
SET active = (key IN ('tecnologia', 'moda', 'hogar'))
WHERE key IN (SELECT key FROM public.categories);
