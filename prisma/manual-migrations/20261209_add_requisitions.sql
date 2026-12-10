CREATE TABLE `requisitions` (
    `id` VARCHAR(36) NOT NULL,
    `request_number` VARCHAR(40) NOT NULL,
    `title` VARCHAR(180) NOT NULL,
    `description` TEXT NOT NULL,
    `category` ENUM('GOODS', 'SERVICES', 'TRAVEL', 'REIMBURSEMENT', 'UTILITIES', 'OTHER') NOT NULL,
    `requires_payment` BOOLEAN NOT NULL DEFAULT true,
    `amount` DECIMAL(12, 2) NOT NULL DEFAULT 0,
    `amount_paid` DECIMAL(12, 2) NOT NULL DEFAULT 0,
    `beneficiary_name` VARCHAR(180) NULL,
    `destination_provider` VARCHAR(120) NULL,
    `destination_account` VARCHAR(120) NULL,
    `status` ENUM('DRAFT', 'PENDING_DIRECTOR', 'DIRECTOR_RETURNED', 'PENDING_FINANCE', 'FINANCE_RETURNED', 'FINANCE_REVIEWED', 'PARTIALLY_PAID', 'APPROVED', 'PAID', 'REJECTED') NOT NULL DEFAULT 'DRAFT',
    `requested_by_id` VARCHAR(191) NOT NULL,
    `submitted_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    UNIQUE INDEX `requisitions_request_number_key` (`request_number`),
    INDEX `requisitions_status_created_at_idx` (`status`, `created_at`),
    INDEX `requisitions_requested_by_id_created_at_idx` (`requested_by_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `requisition_documents` (
    `id` VARCHAR(36) NOT NULL,
    `requisition_id` VARCHAR(36) NOT NULL,
    `document_type` ENUM('SUPPORTING', 'QUOTE', 'INVOICE') NOT NULL DEFAULT 'SUPPORTING',
    `original_name` VARCHAR(255) NOT NULL,
    `storage_key` VARCHAR(500) NOT NULL,
    `mime_type` VARCHAR(120) NOT NULL,
    `size_bytes` INTEGER NOT NULL,
    `uploaded_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE INDEX `requisition_documents_storage_key_key` (`storage_key`),
    INDEX `requisition_documents_requisition_id_uploaded_at_idx` (`requisition_id`, `uploaded_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `requisition_approval_logs` (
    `id` VARCHAR(36) NOT NULL,
    `requisition_id` VARCHAR(36) NOT NULL,
    `actor_id` VARCHAR(191) NOT NULL,
    `actor_role` ENUM('STUDENT', 'LECTURER', 'SECRETARIAT', 'HEAD_OF_PROGRAMS', 'FINANCE', 'ADMINISTRATION', 'HEAD_OF_HOSOM', 'DIRECTOR', 'SYSTEM_ADMIN') NOT NULL,
    `action` ENUM('SUBMITTED', 'APPROVED', 'RETURNED', 'REJECTED', 'FINANCE_APPROVED', 'PAYMENT_RECORDED') NOT NULL,
    `from_status` ENUM('DRAFT', 'PENDING_DIRECTOR', 'DIRECTOR_RETURNED', 'PENDING_FINANCE', 'FINANCE_RETURNED', 'FINANCE_REVIEWED', 'PARTIALLY_PAID', 'APPROVED', 'PAID', 'REJECTED') NOT NULL,
    `to_status` ENUM('DRAFT', 'PENDING_DIRECTOR', 'DIRECTOR_RETURNED', 'PENDING_FINANCE', 'FINANCE_RETURNED', 'FINANCE_REVIEWED', 'PARTIALLY_PAID', 'APPROVED', 'PAID', 'REJECTED') NOT NULL,
    `note` TEXT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX `requisition_approval_logs_requisition_id_created_at_idx` (`requisition_id`, `created_at`),
    INDEX `requisition_approval_logs_actor_id_idx` (`actor_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `requisition_payments` (
    `id` VARCHAR(36) NOT NULL,
    `requisition_id` VARCHAR(36) NOT NULL,
    `amount` DECIMAL(12, 2) NOT NULL,
    `method` ENUM('CASH', 'BANK_TRANSFER', 'AIRTEL_MONEY', 'TNM_MPAMBA', 'OTHER') NOT NULL,
    `reference` VARCHAR(100) NULL,
    `notes` VARCHAR(500) NULL,
    `paid_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `recorded_by_id` VARCHAR(191) NOT NULL,
    `receipt_original_name` VARCHAR(255) NULL,
    `receipt_storage_key` VARCHAR(500) NULL,
    `receipt_mime_type` VARCHAR(120) NULL,
    `receipt_size_bytes` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE INDEX `requisition_payments_reference_key` (`reference`),
    INDEX `requisition_payments_requisition_id_paid_at_idx` (`requisition_id`, `paid_at`),
    INDEX `requisition_payments_recorded_by_id_idx` (`recorded_by_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `requisitions`
    ADD CONSTRAINT `requisitions_requested_by_id_fkey`
    FOREIGN KEY (`requested_by_id`) REFERENCES `users`(`id`)
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `requisition_documents`
    ADD CONSTRAINT `requisition_documents_requisition_id_fkey`
    FOREIGN KEY (`requisition_id`) REFERENCES `requisitions`(`id`)
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `requisition_approval_logs`
    ADD CONSTRAINT `requisition_approval_logs_requisition_id_fkey`
    FOREIGN KEY (`requisition_id`) REFERENCES `requisitions`(`id`)
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `requisition_approval_logs`
    ADD CONSTRAINT `requisition_approval_logs_actor_id_fkey`
    FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`)
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `requisition_payments`
    ADD CONSTRAINT `requisition_payments_requisition_id_fkey`
    FOREIGN KEY (`requisition_id`) REFERENCES `requisitions`(`id`)
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `requisition_payments`
    ADD CONSTRAINT `requisition_payments_recorded_by_id_fkey`
    FOREIGN KEY (`recorded_by_id`) REFERENCES `users`(`id`)
    ON DELETE RESTRICT ON UPDATE CASCADE;
