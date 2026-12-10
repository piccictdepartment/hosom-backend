ALTER TABLE `fee_structures`
  ADD COLUMN `category` ENUM('TUITION', 'REGISTRATION', 'EXAMINATION', 'LIBRARY', 'ACCOMMODATION', 'OTHER')
    NOT NULL DEFAULT 'OTHER',
  ADD INDEX `fee_structures_category_idx` (`category`);

ALTER TABLE `fee_receipts`
  ADD COLUMN `category` ENUM('TUITION', 'REGISTRATION', 'EXAMINATION', 'LIBRARY', 'ACCOMMODATION', 'OTHER')
    NOT NULL DEFAULT 'OTHER',
  ADD INDEX `fee_receipts_category_issued_at_idx` (`category`, `issued_at`);

CREATE TABLE `finance_documents` (
  `id` VARCHAR(36) NOT NULL,
  `title` VARCHAR(180) NOT NULL,
  `description` VARCHAR(1000) NULL,
  `category` ENUM('BANK_STATEMENT', 'BUDGET', 'FEE_SCHEDULE', 'INVOICE', 'PAYMENT_SUPPORT', 'AUDIT', 'OTHER') NOT NULL,
  `original_name` VARCHAR(255) NOT NULL,
  `storage_key` VARCHAR(500) NOT NULL,
  `mime_type` VARCHAR(120) NOT NULL,
  `size_bytes` INTEGER NOT NULL,
  `status` ENUM('ACTIVE', 'ARCHIVED') NOT NULL DEFAULT 'ACTIVE',
  `archived_at` DATETIME(3) NULL,
  `uploaded_by_id` VARCHAR(191) NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL,

  UNIQUE INDEX `finance_documents_storage_key_key` (`storage_key`),
  INDEX `finance_documents_category_status_created_at_idx` (`category`, `status`, `created_at`),
  INDEX `finance_documents_uploaded_by_id_created_at_idx` (`uploaded_by_id`, `created_at`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `finance_reports` (
  `id` VARCHAR(36) NOT NULL,
  `title` VARCHAR(180) NOT NULL,
  `category` ENUM('COLLECTIONS', 'BALANCES', 'PAYMENT_METHODS', 'REQUISITIONS') NOT NULL,
  `period_from` DATETIME(3) NULL,
  `period_to` DATETIME(3) NULL,
  `data` JSON NOT NULL,
  `generated_by_id` VARCHAR(191) NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  INDEX `finance_reports_category_created_at_idx` (`category`, `created_at`),
  INDEX `finance_reports_generated_by_id_created_at_idx` (`generated_by_id`, `created_at`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `finance_documents`
  ADD CONSTRAINT `finance_documents_uploaded_by_id_fkey`
  FOREIGN KEY (`uploaded_by_id`) REFERENCES `users`(`id`)
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `finance_reports`
  ADD CONSTRAINT `finance_reports_generated_by_id_fkey`
  FOREIGN KEY (`generated_by_id`) REFERENCES `users`(`id`)
  ON DELETE RESTRICT ON UPDATE CASCADE;
