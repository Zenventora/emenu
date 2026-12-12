-- Protect eMenu's Prisma-managed private tables from Supabase Data API access.
-- The eMenu Express/Prisma server connects through DATABASE_URL as the postgres owner.
-- That trusted server path continues to work; browser roles receive no table privileges.
DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    '_prisma_migrations',
    'users',
    'sessions',
    'otps',
    'businesses',
    'categories',
    'menus',
    'products',
    'qr_codes'
  ]
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM PUBLIC, anon, authenticated', table_name);
  END LOOP;
END
$$;
