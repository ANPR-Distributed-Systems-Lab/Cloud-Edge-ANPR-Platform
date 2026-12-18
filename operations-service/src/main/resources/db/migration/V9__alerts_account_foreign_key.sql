-- An alert set before any device was paired had no account row. Those accounts are added first,
-- so the key holds for every stored alert and no alert is removed.
INSERT INTO accounts (account_id)
SELECT DISTINCT account_id FROM alerts
ON CONFLICT DO NOTHING;

-- No new index: account_id leads uq_alerts_account_plate, which serves the checks of this key.
ALTER TABLE alerts ADD FOREIGN KEY (account_id) REFERENCES accounts (account_id);
