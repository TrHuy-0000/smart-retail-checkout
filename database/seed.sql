-- Dữ liệu mẫu để demo. Chạy SAU schema.sql.
-- Thay các UID bên dưới bằng UID thật mà Wokwi/đầu đọc in ra Serial Monitor ("RFID UID: ...").

insert into public.products (sku, name, price, category, low_stock_threshold) values
  ('TSHIRT-WHITE-M', 'Áo thun trắng size M', 199000, 'Áo',      2),
  ('JEANS-BLUE-30',  'Quần jean xanh 30',    459000, 'Quần',    2),
  ('CAP-BLACK',      'Mũ lưỡi trai đen',     129000, 'Phụ kiện', 1)
on conflict (sku) do nothing;

insert into public.inventory (uid, sku) values
  ('01:02:03:04', 'TSHIRT-WHITE-M'),
  ('11:22:33:44', 'TSHIRT-WHITE-M'),
  ('A1:B2:C3:D4', 'JEANS-BLUE-30'),
  ('C0:FF:EE:01', 'CAP-BLACK')
on conflict (uid) do nothing;

insert into public.special_cards (uid, kind, label, discount_fixed, discount_percent, max_uses) values
  ('AD:01:AD:01', 'ADMIN',   'Thẻ quản lý',      0,     0, null),
  ('BC:10:00:00', 'VOUCHER', 'Giảm 10%',          0,    10, 100),
  ('5A:50:00:00', 'VOUCHER', 'Giảm 50.000đ',  50000,     0, 20)
on conflict (uid) do nothing;
