-- Students submit fee payments with a proof of payment; Finance approves or rejects them.
ALTER TABLE `fee_payments`
  MODIFY `status` ENUM('PENDING', 'CONFIRMED', 'REVERSED', 'REJECTED') NOT NULL DEFAULT 'PENDING',
  ADD COLUMN `submitted_by_student` BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN `proof_name` VARCHAR(255) NULL,
  ADD COLUMN `proof_url` VARCHAR(500) NULL,
  ADD COLUMN `proof_mime_type` VARCHAR(120) NULL,
  ADD COLUMN `proof_size` INTEGER NULL,
  ADD COLUMN `reviewed_by_id` VARCHAR(191) NULL,
  ADD COLUMN `reviewed_at` DATETIME(3) NULL,
  ADD COLUMN `review_note` VARCHAR(500) NULL;

CREATE INDEX `fee_payments_reviewed_by_id_idx` ON `fee_payments`(`reviewed_by_id`);

ALTER TABLE `fee_payments`
  ADD CONSTRAINT `fee_payments_reviewed_by_id_fkey` FOREIGN KEY (`reviewed_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
