-- CreateTable
CREATE TABLE `audit_logs` (
    `id` VARCHAR(191) NOT NULL,
    `actor_id` VARCHAR(191) NULL,
    `actor_email` VARCHAR(255) NULL,
    `actor_role` ENUM('STUDENT', 'LECTURER', 'SECRETARIAT', 'FINANCE', 'ADMINISTRATION', 'HEAD_OF_PROGRAMS', 'HEAD_OF_HOSOM', 'DIRECTOR', 'MEDIA', 'SYSTEM_ADMIN') NULL,
    `action` VARCHAR(120) NOT NULL,
    `resource` VARCHAR(80) NOT NULL,
    `resource_id` VARCHAR(64) NULL,
    `method` VARCHAR(10) NULL,
    `path` VARCHAR(255) NULL,
    `status_code` INTEGER NULL,
    `outcome` ENUM('SUCCESS', 'FAILURE', 'DENIED') NOT NULL DEFAULT 'SUCCESS',
    `summary` VARCHAR(255) NULL,
    `ip_address` VARCHAR(64) NULL,
    `user_agent` VARCHAR(255) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `audit_logs_created_at_idx`(`created_at`),
    INDEX `audit_logs_actor_id_created_at_idx`(`actor_id`, `created_at`),
    INDEX `audit_logs_resource_created_at_idx`(`resource`, `created_at`),
    INDEX `audit_logs_outcome_created_at_idx`(`outcome`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `staff_profiles` (
    `id` VARCHAR(191) NOT NULL,
    `user_id` VARCHAR(191) NOT NULL,
    `staff_number` VARCHAR(40) NOT NULL,
    `department` VARCHAR(100) NOT NULL,
    `designation` VARCHAR(120) NOT NULL,
    `employment_type` ENUM('FULL_TIME', 'PART_TIME', 'CONTRACT', 'VOLUNTEER') NOT NULL DEFAULT 'FULL_TIME',
    `status` ENUM('ACTIVE', 'ON_LEAVE', 'SUSPENDED', 'EXITED') NOT NULL DEFAULT 'ACTIVE',
    `start_date` DATETIME(3) NULL,
    `office_location` VARCHAR(120) NULL,
    `phone_extension` VARCHAR(20) NULL,
    `notes` TEXT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `staff_profiles_user_id_key`(`user_id`),
    UNIQUE INDEX `staff_profiles_staff_number_key`(`staff_number`),
    INDEX `staff_profiles_department_idx`(`department`),
    INDEX `staff_profiles_status_idx`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `system_settings` (
    `key` VARCHAR(80) NOT NULL,
    `value` TEXT NOT NULL,
    `updated_by_id` VARCHAR(191) NULL,
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `integrations` (
    `id` VARCHAR(191) NOT NULL,
    `key` VARCHAR(60) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `category` ENUM('EMAIL', 'PAYMENTS', 'VIDEO', 'STORAGE', 'SMS', 'IDENTITY', 'OTHER') NOT NULL,
    `provider` VARCHAR(120) NULL,
    `status` ENUM('PLANNED', 'CONFIGURED', 'CONNECTED', 'DISABLED', 'ERROR') NOT NULL DEFAULT 'PLANNED',
    `endpoint_url` VARCHAR(255) NULL,
    `owner` VARCHAR(120) NULL,
    `notes` TEXT NULL,
    `last_checked_at` DATETIME(3) NULL,
    `last_check_ok` BOOLEAN NULL,
    `last_check_message` VARCHAR(255) NULL,
    `created_by_id` VARCHAR(191) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `integrations_key_key`(`key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `system_backups` (
    `id` VARCHAR(191) NOT NULL,
    `file_name` VARCHAR(160) NULL,
    `size_bytes` INTEGER NOT NULL DEFAULT 0,
    `checksum` VARCHAR(64) NULL,
    `table_count` INTEGER NOT NULL DEFAULT 0,
    `row_count` INTEGER NOT NULL DEFAULT 0,
    `status` ENUM('RUNNING', 'COMPLETED', 'FAILED') NOT NULL DEFAULT 'RUNNING',
    `note` VARCHAR(255) NULL,
    `error_message` VARCHAR(255) NULL,
    `verified_at` DATETIME(3) NULL,
    `verified_ok` BOOLEAN NULL,
    `created_by_id` VARCHAR(191) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `completed_at` DATETIME(3) NULL,

    INDEX `system_backups_created_at_idx`(`created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `mail_messages` (
    `id` VARCHAR(191) NOT NULL,
    `subject` VARCHAR(200) NOT NULL,
    `body` TEXT NOT NULL,
    `audience_roles` VARCHAR(255) NULL,
    `status` ENUM('DRAFT', 'SENDING', 'SENT', 'PARTIAL', 'FAILED') NOT NULL DEFAULT 'DRAFT',
    `sent_count` INTEGER NOT NULL DEFAULT 0,
    `failed_count` INTEGER NOT NULL DEFAULT 0,
    `sent_at` DATETIME(3) NULL,
    `created_by_id` VARCHAR(191) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `mail_messages_status_created_at_idx`(`status`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `mail_recipients` (
    `id` VARCHAR(191) NOT NULL,
    `message_id` VARCHAR(191) NOT NULL,
    `user_id` VARCHAR(191) NULL,
    `email` VARCHAR(255) NOT NULL,
    `name` VARCHAR(200) NULL,
    `status` ENUM('PENDING', 'SENT', 'FAILED') NOT NULL DEFAULT 'PENDING',
    `error` VARCHAR(255) NULL,
    `sent_at` DATETIME(3) NULL,

    UNIQUE INDEX `mail_recipients_message_id_email_key`(`message_id`, `email`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `audit_logs` ADD CONSTRAINT `audit_logs_actor_id_fkey` FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `staff_profiles` ADD CONSTRAINT `staff_profiles_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `system_settings` ADD CONSTRAINT `system_settings_updated_by_id_fkey` FOREIGN KEY (`updated_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `integrations` ADD CONSTRAINT `integrations_created_by_id_fkey` FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `system_backups` ADD CONSTRAINT `system_backups_created_by_id_fkey` FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `mail_messages` ADD CONSTRAINT `mail_messages_created_by_id_fkey` FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `mail_recipients` ADD CONSTRAINT `mail_recipients_message_id_fkey` FOREIGN KEY (`message_id`) REFERENCES `mail_messages`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `mail_recipients` ADD CONSTRAINT `mail_recipients_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

