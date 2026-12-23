-- Extreme sitting controls: security mode, session/IP lock, drawn papers, integrity events, snapshots.

ALTER TABLE `assessments`
  ADD COLUMN `security_mode` ENUM('STANDARD', 'EXTREME') NOT NULL DEFAULT 'STANDARD',
  ADD COLUMN `require_camera` BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN `require_fullscreen` BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN `bind_session` BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN `bind_ip` BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN `pool_size` INTEGER NULL,
  ADD COLUMN `sequential_questions` BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE `assessment_attempts`
  MODIFY COLUMN `status` ENUM('IN_PROGRESS', 'SUBMITTED', 'VOIDED') NOT NULL DEFAULT 'IN_PROGRESS',
  ADD COLUMN `session_id` VARCHAR(191) NULL,
  ADD COLUMN `ip_address` VARCHAR(64) NULL,
  ADD COLUMN `user_agent` VARCHAR(255) NULL,
  ADD COLUMN `last_heartbeat_at` DATETIME(3) NULL,
  ADD COLUMN `current_index` INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN `leave_count` INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN `flagged` BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN `flag_reason` VARCHAR(255) NULL,
  ADD COLUMN `identity_storage_key` VARCHAR(500) NULL,
  ADD COLUMN `voided_at` DATETIME(3) NULL,
  ADD COLUMN `voided_by_id` VARCHAR(191) NULL,
  ADD COLUMN `void_reason` ENUM('EXIT', 'LEAVE', 'CAMERA', 'SESSION', 'IP', 'STAFF') NULL,
  ADD INDEX `assessment_attempts_session_id_idx`(`session_id`);

CREATE TABLE `assessment_attempt_questions` (
  `id` VARCHAR(191) NOT NULL,
  `attempt_id` VARCHAR(191) NOT NULL,
  `question_id` VARCHAR(191) NOT NULL,
  `order` INTEGER NOT NULL,
  UNIQUE INDEX `assessment_attempt_questions_attempt_id_question_id_key`(`attempt_id`, `question_id`),
  INDEX `assessment_attempt_questions_attempt_id_order_idx`(`attempt_id`, `order`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `assessment_integrity_events` (
  `id` VARCHAR(191) NOT NULL,
  `attempt_id` VARCHAR(191) NOT NULL,
  `type` VARCHAR(40) NOT NULL,
  `meta` JSON NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `assessment_integrity_events_attempt_id_created_at_idx`(`attempt_id`, `created_at`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `assessment_snapshots` (
  `id` VARCHAR(191) NOT NULL,
  `attempt_id` VARCHAR(191) NOT NULL,
  `storage_key` VARCHAR(500) NOT NULL,
  `kind` VARCHAR(20) NOT NULL,
  `flags` JSON NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `assessment_snapshots_attempt_id_created_at_idx`(`attempt_id`, `created_at`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `assessment_attempt_questions`
  ADD CONSTRAINT `assessment_attempt_questions_attempt_id_fkey` FOREIGN KEY (`attempt_id`) REFERENCES `assessment_attempts`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT `assessment_attempt_questions_question_id_fkey` FOREIGN KEY (`question_id`) REFERENCES `assessment_questions`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `assessment_integrity_events`
  ADD CONSTRAINT `assessment_integrity_events_attempt_id_fkey` FOREIGN KEY (`attempt_id`) REFERENCES `assessment_attempts`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `assessment_snapshots`
  ADD CONSTRAINT `assessment_snapshots_attempt_id_fkey` FOREIGN KEY (`attempt_id`) REFERENCES `assessment_attempts`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
