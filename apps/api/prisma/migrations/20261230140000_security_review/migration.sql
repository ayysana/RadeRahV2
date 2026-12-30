-- Phase 8 security review
-- 1. spot_licences.revokeReason: WHY a licence was revoked ("enrolment" | "staff" | "suspension").
--    Only a licence revoked because its enrolment ended is restored automatically when the
--    learner re-enrols; a staff revocation stays until staff decide otherwise. NULL = revoked
--    before this migration (reason unknown → never restored automatically).
ALTER TABLE "spot_licences" ADD COLUMN "revokeReason" VARCHAR(40);

-- 2. The wallet ledger is append-only at the database level too: rows can be added, never
--    changed or removed (corrections are new reversing entries). Cancelling/deleting accounts
--    with a ledger history is therefore refused as well — suspend instead.
CREATE OR REPLACE FUNCTION "wallet_transactions_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'wallet_transactions is append-only: % is not allowed (add a reversing entry)', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "wallet_transactions_append_only" ON "wallet_transactions";
CREATE TRIGGER "wallet_transactions_append_only"
  BEFORE UPDATE OR DELETE ON "wallet_transactions"
  FOR EACH ROW EXECUTE FUNCTION "wallet_transactions_append_only"();
