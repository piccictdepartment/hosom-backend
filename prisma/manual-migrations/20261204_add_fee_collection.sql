CREATE TABLE `fee_structures` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(150) NOT NULL,
    `description` VARCHAR(500) NULL,
    `amount` DECIMAL(12, 2) NOT NULL,
    `academic_period_id` VARCHAR(191) NOT NULL,
    `program_id` VARCHAR(191) NULL,
    `status` ENUM('ACTIVE', 'INACTIVE') NOT NULL DEFAULT 'ACTIVE',
    `due_date` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    INDEX `fee_structures_academic_period_id_idx` (`academic_period_id`),
    INDEX `fee_structures_program_id_idx` (`program_id`),
    INDEX `fee_structures_status_idx` (`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `student_fee_accounts` (
    `id` VARCHAR(191) NOT NULL,
    `student_id` VARCHAR(36) NOT NULL,
    `fee_structure_id` VARCHAR(191) NOT NULL,
    `amount_due` DECIMAL(12, 2) NOT NULL,
    `amount_paid` DECIMAL(12, 2) NOT NULL DEFAULT 0,
    `balance` DECIMAL(12, 2) NOT NULL DEFAULT 0,
    `status` ENUM('OPEN', 'PAID', 'OVERDUE', 'CLOSED') NOT NULL DEFAULT 'OPEN',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    INDEX `student_fee_accounts_student_id_idx` (`student_id`),
    INDEX `student_fee_accounts_fee_structure_id_idx` (`fee_structure_id`),
    INDEX `student_fee_accounts_status_idx` (`status`),
    UNIQUE INDEX `student_fee_accounts_student_id_fee_structure_id_key` (`student_id`, `fee_structure_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `fee_payments` (
    `id` VARCHAR(191) NOT NULL,
    `student_fee_account_id` VARCHAR(191) NOT NULL,
    `amount` DECIMAL(12, 2) NOT NULL,
    `method` ENUM('CASH', 'BANK_TRANSFER', 'AIRTEL_MONEY', 'TNM_MPAMBA', 'OTHER') NOT NULL,
    `reference` VARCHAR(100) NULL,
    `status` ENUM('PENDING', 'CONFIRMED', 'REVERSED') NOT NULL DEFAULT 'PENDING',
    `paid_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `recorded_by_id` VARCHAR(191) NOT NULL,
    `notes` VARCHAR(500) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    UNIQUE INDEX `fee_payments_reference_key` (`reference`),
    INDEX `fee_payments_student_fee_account_id_idx` (`student_fee_account_id`),
    INDEX `fee_payments_recorded_by_id_idx` (`recorded_by_id`),
    INDEX `fee_payments_status_idx` (`status`),
    INDEX `fee_payments_paid_at_idx` (`paid_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `fee_receipts` (
    `id` VARCHAR(191) NOT NULL,
    `payment_id` VARCHAR(191) NOT NULL,
    `receipt_number` VARCHAR(50) NOT NULL,
    `issued_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `issued_by_id` VARCHAR(191) NOT NULL,
    UNIQUE INDEX `fee_receipts_payment_id_key` (`payment_id`),
    UNIQUE INDEX `fee_receipts_receipt_number_key` (`receipt_number`),
    INDEX `fee_receipts_issued_by_id_idx` (`issued_by_id`),
    INDEX `fee_receipts_issued_at_idx` (`issued_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `fee_structures`
    ADD CONSTRAINT `fee_structures_academic_period_id_fkey`
    FOREIGN KEY (`academic_period_id`) REFERENCES `academic_periods`(`id`)
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `fee_structures`
    ADD CONSTRAINT `fee_structures_program_id_fkey`
    FOREIGN KEY (`program_id`) REFERENCES `programs`(`id`)
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `student_fee_accounts`
    ADD CONSTRAINT `student_fee_accounts_student_id_fkey`
    FOREIGN KEY (`student_id`) REFERENCES `student`(`id`)
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `student_fee_accounts`
    ADD CONSTRAINT `student_fee_accounts_fee_structure_id_fkey`
    FOREIGN KEY (`fee_structure_id`) REFERENCES `fee_structures`(`id`)
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `fee_payments`
    ADD CONSTRAINT `fee_payments_student_fee_account_id_fkey`
    FOREIGN KEY (`student_fee_account_id`) REFERENCES `student_fee_accounts`(`id`)
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `fee_payments`
    ADD CONSTRAINT `fee_payments_recorded_by_id_fkey`
    FOREIGN KEY (`recorded_by_id`) REFERENCES `users`(`id`)
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `fee_receipts`
    ADD CONSTRAINT `fee_receipts_payment_id_fkey`
    FOREIGN KEY (`payment_id`) REFERENCES `fee_payments`(`id`)
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `fee_receipts`
    ADD CONSTRAINT `fee_receipts_issued_by_id_fkey`
    FOREIGN KEY (`issued_by_id`) REFERENCES `users`(`id`)
    ON DELETE RESTRICT ON UPDATE CASCADE;
