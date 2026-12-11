-- AlterTable
ALTER TABLE `requisition_approval_logs` MODIFY `actor_role` ENUM('STUDENT', 'LECTURER', 'SECRETARIAT', 'FINANCE', 'ADMINISTRATION', 'HEAD_OF_PROGRAMS', 'HEAD_OF_HOSOM', 'DIRECTOR', 'MEDIA', 'SYSTEM_ADMIN') NOT NULL;

-- AlterTable
ALTER TABLE `requisitions` MODIFY `category` ENUM('GOODS', 'SERVICES', 'TRAVEL', 'REIMBURSEMENT', 'UTILITIES', 'POLICY_CHANGE', 'ACADEMIC', 'COMMUNICATION', 'OTHER') NOT NULL;

-- CreateTable
CREATE TABLE `announcements` (
    `id` VARCHAR(36) NOT NULL,
    `title` VARCHAR(180) NOT NULL,
    `body` TEXT NOT NULL,
    `category` ENUM('ACADEMIC_RESULTS', 'ACADEMIC_CALENDAR', 'POLICY_CHANGE', 'GENERAL', 'STAFF', 'GRADUATION', 'OTHER') NOT NULL,
    `audience` ENUM('ALL_USERS', 'STUDENTS', 'STAFF', 'SPECIFIC_USERS') NOT NULL,
    `status` ENUM('PUBLISHED', 'ARCHIVED') NOT NULL DEFAULT 'PUBLISHED',
    `created_by_id` VARCHAR(191) NOT NULL,
    `requisition_id` VARCHAR(36) NULL,
    `published_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `expires_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `announcements_requisition_id_key`(`requisition_id`),
    INDEX `announcements_status_published_at_idx`(`status`, `published_at`),
    INDEX `announcements_category_published_at_idx`(`category`, `published_at`),
    INDEX `announcements_created_by_id_created_at_idx`(`created_by_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `announcement_recipients` (
    `id` VARCHAR(36) NOT NULL,
    `announcement_id` VARCHAR(36) NOT NULL,
    `user_id` VARCHAR(191) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `announcement_recipients_user_id_created_at_idx`(`user_id`, `created_at`),
    UNIQUE INDEX `announcement_recipients_announcement_id_user_id_key`(`announcement_id`, `user_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `institutional_events` (
    `id` VARCHAR(36) NOT NULL,
    `title` VARCHAR(180) NOT NULL,
    `description` TEXT NOT NULL,
    `location` VARCHAR(255) NOT NULL,
    `spoc` VARCHAR(180) NOT NULL,
    `starts_at` DATETIME(3) NOT NULL,
    `ends_at` DATETIME(3) NULL,
    `audience` ENUM('ALL_USERS', 'STUDENTS', 'STAFF', 'SPECIFIC_USERS') NOT NULL,
    `requires_director_approval` BOOLEAN NOT NULL DEFAULT true,
    `requires_payment` BOOLEAN NOT NULL DEFAULT false,
    `amount` DECIMAL(12, 2) NOT NULL DEFAULT 0,
    `amount_paid` DECIMAL(12, 2) NOT NULL DEFAULT 0,
    `beneficiary_name` VARCHAR(180) NULL,
    `destination_provider` VARCHAR(120) NULL,
    `destination_account` VARCHAR(120) NULL,
    `status` ENUM('DRAFT', 'PENDING_DIRECTOR', 'DIRECTOR_RETURNED', 'PENDING_FINANCE', 'FINANCE_RETURNED', 'FINANCE_REVIEWED', 'SCHEDULED', 'PARTIALLY_PAID', 'COMPLETED', 'CANCELLED', 'REJECTED') NOT NULL DEFAULT 'DRAFT',
    `created_by_id` VARCHAR(191) NOT NULL,
    `submitted_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `institutional_events_status_starts_at_idx`(`status`, `starts_at`),
    INDEX `institutional_events_created_by_id_created_at_idx`(`created_by_id`, `created_at`),
    INDEX `institutional_events_audience_starts_at_idx`(`audience`, `starts_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `event_recipients` (
    `id` VARCHAR(36) NOT NULL,
    `event_id` VARCHAR(36) NOT NULL,
    `user_id` VARCHAR(191) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `event_recipients_user_id_created_at_idx`(`user_id`, `created_at`),
    UNIQUE INDEX `event_recipients_event_id_user_id_key`(`event_id`, `user_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `institutional_event_logs` (
    `id` VARCHAR(36) NOT NULL,
    `event_id` VARCHAR(36) NOT NULL,
    `actor_id` VARCHAR(191) NOT NULL,
    `actor_role` ENUM('STUDENT', 'LECTURER', 'SECRETARIAT', 'FINANCE', 'ADMINISTRATION', 'HEAD_OF_PROGRAMS', 'HEAD_OF_HOSOM', 'DIRECTOR', 'MEDIA', 'SYSTEM_ADMIN') NOT NULL,
    `action` ENUM('SUBMITTED', 'APPROVED', 'RETURNED', 'REJECTED', 'FINANCE_APPROVED', 'PAYMENT_RECORDED', 'COMPLETED', 'CANCELLED') NOT NULL,
    `from_status` ENUM('DRAFT', 'PENDING_DIRECTOR', 'DIRECTOR_RETURNED', 'PENDING_FINANCE', 'FINANCE_RETURNED', 'FINANCE_REVIEWED', 'SCHEDULED', 'PARTIALLY_PAID', 'COMPLETED', 'CANCELLED', 'REJECTED') NOT NULL,
    `to_status` ENUM('DRAFT', 'PENDING_DIRECTOR', 'DIRECTOR_RETURNED', 'PENDING_FINANCE', 'FINANCE_RETURNED', 'FINANCE_REVIEWED', 'SCHEDULED', 'PARTIALLY_PAID', 'COMPLETED', 'CANCELLED', 'REJECTED') NOT NULL,
    `note` TEXT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `institutional_event_logs_event_id_created_at_idx`(`event_id`, `created_at`),
    INDEX `institutional_event_logs_actor_id_idx`(`actor_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `institutional_event_payments` (
    `id` VARCHAR(36) NOT NULL,
    `event_id` VARCHAR(36) NOT NULL,
    `amount` DECIMAL(12, 2) NOT NULL,
    `method` ENUM('CASH', 'BANK_TRANSFER', 'AIRTEL_MONEY', 'TNM_MPAMBA', 'OTHER') NOT NULL,
    `reference` VARCHAR(100) NULL,
    `notes` VARCHAR(500) NULL,
    `paid_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `recorded_by_id` VARCHAR(191) NOT NULL,
    `receipt_original_name` VARCHAR(255) NOT NULL,
    `receipt_storage_key` VARCHAR(500) NOT NULL,
    `receipt_mime_type` VARCHAR(120) NOT NULL,
    `receipt_size_bytes` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `institutional_event_payments_reference_key`(`reference`),
    UNIQUE INDEX `institutional_event_payments_receipt_storage_key_key`(`receipt_storage_key`),
    INDEX `institutional_event_payments_event_id_paid_at_idx`(`event_id`, `paid_at`),
    INDEX `institutional_event_payments_recorded_by_id_idx`(`recorded_by_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `in_app_notifications` (
    `id` VARCHAR(36) NOT NULL,
    `user_id` VARCHAR(191) NOT NULL,
    `title` VARCHAR(180) NOT NULL,
    `message` TEXT NOT NULL,
    `type` ENUM('ANNOUNCEMENT', 'EVENT', 'WORKFLOW') NOT NULL,
    `entity_type` VARCHAR(40) NULL,
    `entity_id` VARCHAR(36) NULL,
    `href` VARCHAR(255) NULL,
    `read_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `in_app_notifications_user_id_read_at_created_at_idx`(`user_id`, `read_at`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `announcements` ADD CONSTRAINT `announcements_created_by_id_fkey` FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `announcements` ADD CONSTRAINT `announcements_requisition_id_fkey` FOREIGN KEY (`requisition_id`) REFERENCES `requisitions`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `announcement_recipients` ADD CONSTRAINT `announcement_recipients_announcement_id_fkey` FOREIGN KEY (`announcement_id`) REFERENCES `announcements`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `announcement_recipients` ADD CONSTRAINT `announcement_recipients_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `institutional_events` ADD CONSTRAINT `institutional_events_created_by_id_fkey` FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `event_recipients` ADD CONSTRAINT `event_recipients_event_id_fkey` FOREIGN KEY (`event_id`) REFERENCES `institutional_events`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `event_recipients` ADD CONSTRAINT `event_recipients_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `institutional_event_logs` ADD CONSTRAINT `institutional_event_logs_event_id_fkey` FOREIGN KEY (`event_id`) REFERENCES `institutional_events`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `institutional_event_logs` ADD CONSTRAINT `institutional_event_logs_actor_id_fkey` FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `institutional_event_payments` ADD CONSTRAINT `institutional_event_payments_event_id_fkey` FOREIGN KEY (`event_id`) REFERENCES `institutional_events`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `institutional_event_payments` ADD CONSTRAINT `institutional_event_payments_recorded_by_id_fkey` FOREIGN KEY (`recorded_by_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `in_app_notifications` ADD CONSTRAINT `in_app_notifications_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
