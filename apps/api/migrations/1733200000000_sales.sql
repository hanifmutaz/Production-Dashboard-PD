-- Up Migration
-- Menu Sales: harga per pcs (riwayat, tidak pernah ditimpa) dan kurs bulanan ke Yen pusat.
-- Tanggal disimpan sebagai teks YYYY-MM-DD (sama dengan line_day_notes) agar bebas zona waktu.

-- Harga per lokasi dari awal: 'internal' = harga jual ke pusat; sgp/systech (nanti) = harga jual mereka ke Hirose.
-- Perubahan harga = baris baru (effective_from baru). Tidak ada UPDATE/DELETE dari aplikasi.
CREATE TABLE product_prices (
  id              bigserial PRIMARY KEY,
  location        text NOT NULL REFERENCES locations(code),
  cl_no           text NOT NULL CHECK (length(cl_no) BETWEEN 1 AND 60),
  currency        text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  price           numeric NOT NULL CHECK (price > 0),
  effective_from  text NOT NULL CHECK (length(effective_from) = 10),
  created_by      integer REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (location, cl_no, effective_from)
);
CREATE INDEX product_prices_lookup_idx ON product_prices (location, cl_no, effective_from);

-- Kurs tetap per bulan (budget rate): berapa Yen untuk 1 satuan mata uang. JPY tidak disimpan (selalu 1).
CREATE TABLE fx_rates (
  currency     text NOT NULL CHECK (currency ~ '^[A-Z]{3}$' AND currency <> 'JPY'),
  year         integer NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  month        integer NOT NULL CHECK (month BETWEEN 1 AND 12),
  rate_to_jpy  numeric NOT NULL CHECK (rate_to_jpy > 0),
  version      integer NOT NULL DEFAULT 1,
  updated_by   integer REFERENCES users(id),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (currency, year, month)
);

-- Harga dan omzet sensitif: hanya Admin bawaan yang langsung dapat izin; role lain diberi manual.
INSERT INTO role_permissions (role_id, permission)
SELECT r.id, p.permission FROM roles r
JOIN (VALUES ('admin', 'sales.view'), ('admin', 'sales.edit')) AS p(role_code, permission) ON p.role_code = r.code;

-- Down Migration
DELETE FROM role_permissions WHERE permission IN ('sales.view', 'sales.edit');
DROP TABLE IF EXISTS fx_rates;
DROP TABLE IF EXISTS product_prices;
