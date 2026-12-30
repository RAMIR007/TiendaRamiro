DO $taxonomy_test$
DECLARE
  v_stock integer;
BEGIN
  IF (SELECT count(*) FROM public.categories WHERE active) <> 3 THEN
    RAISE EXCEPTION 'Se esperaban exactamente tres secciones públicas';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.products
    WHERE category NOT IN ('tecnologia', 'moda', 'hogar')
  ) THEN
    RAISE EXCEPTION 'Quedaron productos fuera de las tres secciones principales';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.products
    WHERE id = '10000000-0000-4000-8000-000000000001'
      AND category = 'moda'
      AND fashion_type = 'ropa'
      AND brand = 'U.S POLO ASSN'
      AND condition = 'Nuevo con etiquetas'
      AND description NOT LIKE '%rx-manual-fashion:v1:%'
  ) THEN
    RAISE EXCEPTION 'No se normalizaron los metadatos del pantalón U.S. Polo Assn.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.products
    WHERE id = '10000000-0000-4000-8000-000000000002'
      AND category = 'moda'
      AND subcategory = 'Calzado de mujer'
      AND fashion_type = 'calzado de mujer'
      AND brand = 'Reebok'
      AND condition = 'Como nuevo'
  ) THEN
    RAISE EXCEPTION 'No se clasificó correctamente el calzado Reebok';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.products
    WHERE id = '10000000-0000-4000-8000-000000000008'
      AND category = 'moda'
      AND fashion_type = 'sudadera con capucha'
      AND brand = 'Adidas'
      AND condition = 'Nuevo con etiquetas'
      AND description NOT LIKE '%rx-manual-fashion:v1:%'
  ) THEN
    RAISE EXCEPTION 'No se conservó el tipo personalizado de la sudadera Adidas';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.categories
    WHERE key = 'tipo-moda-sudadera-con-capucha' AND active = false
  ) THEN
    RAISE EXCEPTION 'No se creó la opción persistente para sudadera con capucha';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.products
    WHERE id = '10000000-0000-4000-8000-000000000003'
      AND category = 'moda'
      AND subcategory = 'Calzado deportivo'
      AND fashion_type = 'calzado deportivo'
      AND brand = 'Under Armour'
      AND condition = 'Como nuevo'
  ) THEN
    RAISE EXCEPTION 'No se clasificó correctamente el calzado Under Armour';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.products
    WHERE id = '10000000-0000-4000-8000-000000000004'
      AND category = 'hogar'
      AND subcategory = 'Deportes'
  ) THEN
    RAISE EXCEPTION 'El equipamiento deportivo no relacionado con ropa debe permanecer fuera de Moda';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.products
    WHERE id = '10000000-0000-4000-8000-000000000005'
      AND category = 'tecnologia'
      AND subcategory = 'Estaciones de energía'
  ) THEN
    RAISE EXCEPTION 'No se conservó la subcategoría de estaciones de energía';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.products
    WHERE id = '10000000-0000-4000-8000-000000000006'
      AND category = 'hogar'
      AND subcategory = 'Camping'
  ) THEN
    RAISE EXCEPTION 'No se conservó la subcategoría de camping';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.categories
    WHERE key = 'tipo-moda-calzado-de-mujer' AND active = false
  ) OR NOT EXISTS (
    SELECT 1 FROM public.categories
    WHERE key = 'tipo-moda-ropa' AND active = false
  ) THEN
    RAISE EXCEPTION 'Los tipos de Moda deben persistir como opciones internas no públicas';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.categories
    WHERE key IN ('ropa-de-hombre', 'zapatos-de-hombre', 'zapatos-de-mujer', 'deportes')
      AND active = true
  ) THEN
    RAISE EXCEPTION 'Las categorías antiguas no deben seguir apareciendo como secciones';
  END IF;

  SELECT stock INTO v_stock FROM public.products
  WHERE id = '10000000-0000-4000-8000-000000000001';
  IF v_stock <> 7 THEN
    RAISE EXCEPTION 'La migración alteró el inventario del producto';
  END IF;
END
$taxonomy_test$;
