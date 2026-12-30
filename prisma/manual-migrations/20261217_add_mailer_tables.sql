CREATE TABLE IF NOT EXISTS `mailer_contacts` (
  `id` VARCHAR(36) NOT NULL,
  `name` VARCHAR(180) NOT NULL,
  `email` VARCHAR(180) NOT NULL,
  `contact_name` VARCHAR(160) NULL,
  `phone` VARCHAR(40) NULL,
  `address` VARCHAR(255) NULL,
  `created_by_id` VARCHAR(191) NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  INDEX `mailer_contacts_created_by_id_created_at_idx` (`created_by_id`, `created_at`),
  CONSTRAINT `mailer_contacts_created_by_id_fkey` FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `mailer_messages` (
  `id` VARCHAR(36) NOT NULL,
  `subject` VARCHAR(220) NOT NULL,
  `body` TEXT NOT NULL,
  `recipient_emails` TEXT NOT NULL,
  `recipient_names` TEXT NOT NULL,
  `attachment_name` VARCHAR(255) NULL,
  `sender_id` VARCHAR(191) NOT NULL,
  `sender_role` ENUM('SYSTEM_ADMIN', 'ADMINISTRATION', 'HEAD_OF_HOSOM', 'DIRECTOR', 'HEAD_OF_PROGRAMS', 'FINANCE', 'SECRETARIAT', 'LECTURER', 'MEDIA', 'STUDENT') NOT NULL,
  `sent_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  INDEX `mailer_messages_sender_id_sent_at_idx` (`sender_id`, `sent_at`),
  CONSTRAINT `mailer_messages_sender_id_fkey` FOREIGN KEY (`sender_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
