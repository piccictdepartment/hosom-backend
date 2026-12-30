CREATE TABLE `external_organisations` (
  `id` VARCHAR(191) NOT NULL,
  `name` VARCHAR(150) NOT NULL,
  `email` VARCHAR(254) NOT NULL,
  `contact` VARCHAR(120) NULL,
  `phone` VARCHAR(60) NULL,
  `address` VARCHAR(300) NULL,
  `notes` TEXT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL,
  UNIQUE INDEX `external_organisations_email_key` (`email`),
  INDEX `external_organisations_name_idx` (`name`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `external_mail_messages` (
  `id` VARCHAR(191) NOT NULL,
  `subject` VARCHAR(200) NOT NULL,
  `body` TEXT NOT NULL,
  `status` ENUM('SENDING', 'SENT', 'PARTIAL', 'FAILED') NOT NULL DEFAULT 'SENDING',
  `error` VARCHAR(255) NULL,
  `created_by_id` VARCHAR(191) NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `sent_at` DATETIME(3) NULL,
  INDEX `external_mail_messages_created_at_idx` (`created_at`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `external_mail_recipients` (
  `id` VARCHAR(191) NOT NULL,
  `message_id` VARCHAR(191) NOT NULL,
  `organisation_id` VARCHAR(191) NULL,
  `kind` ENUM('TO', 'CC', 'BCC') NOT NULL,
  `name` VARCHAR(150) NULL,
  `email` VARCHAR(254) NOT NULL,
  `status` ENUM('PENDING', 'SENT', 'FAILED') NOT NULL DEFAULT 'PENDING',
  `error` VARCHAR(255) NULL,
  INDEX `external_mail_recipients_message_id_idx` (`message_id`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `external_mail_attachments` (
  `id` VARCHAR(191) NOT NULL,
  `message_id` VARCHAR(191) NOT NULL,
  `file_name` VARCHAR(255) NOT NULL,
  `mime_type` VARCHAR(120) NOT NULL,
  `size_bytes` INTEGER NOT NULL,
  `content` LONGBLOB NOT NULL,
  INDEX `external_mail_attachments_message_id_idx` (`message_id`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `external_mail_messages` ADD CONSTRAINT `external_mail_messages_created_by_id_fkey` FOREIGN KEY (`created_by_id`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `external_mail_recipients` ADD CONSTRAINT `external_mail_recipients_message_id_fkey` FOREIGN KEY (`message_id`) REFERENCES `external_mail_messages` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `external_mail_recipients` ADD CONSTRAINT `external_mail_recipients_organisation_id_fkey` FOREIGN KEY (`organisation_id`) REFERENCES `external_organisations` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `external_mail_attachments` ADD CONSTRAINT `external_mail_attachments_message_id_fkey` FOREIGN KEY (`message_id`) REFERENCES `external_mail_messages` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
