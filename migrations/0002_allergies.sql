-- Allergies are health data, so they have their own column and a record of when the guest
-- agreed to us using them.
ALTER TABLE bookings ADD COLUMN allergies TEXT;
ALTER TABLE bookings ADD COLUMN allergies_ok_at INTEGER;
