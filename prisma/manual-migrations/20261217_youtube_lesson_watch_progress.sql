-- Host lecture videos on YouTube and track each student's start-to-finish watch.
ALTER TABLE `learning_materials`
  ADD COLUMN `youtube_video_id` VARCHAR(20) NULL;

CREATE TABLE `video_watch_progress` (
  `id` VARCHAR(36) NOT NULL,
  `material_id` VARCHAR(191) NOT NULL,
  `student_id` VARCHAR(36) NOT NULL,
  `youtube_video_id` VARCHAR(20) NOT NULL,
  `duration_seconds` INTEGER NULL,
  `last_position_seconds` DOUBLE NOT NULL DEFAULT 0,
  `furthest_watched_seconds` DOUBLE NOT NULL DEFAULT 0,
  `watched_seconds` INTEGER NOT NULL DEFAULT 0,
  `percent_watched` INTEGER NOT NULL DEFAULT 0,
  `watched_ranges` JSON NOT NULL DEFAULT (JSON_ARRAY()),
  `started_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `last_heartbeat_at` DATETIME(3) NULL,
  `completed_at` DATETIME(3) NULL,
  `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `video_watch_progress_unique` (`material_id`, `student_id`),
  INDEX `video_watch_progress_student_idx` (`student_id`),
  CONSTRAINT `video_watch_progress_material_id_fkey`
    FOREIGN KEY (`material_id`) REFERENCES `learning_materials`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `video_watch_progress_student_id_fkey`
    FOREIGN KEY (`student_id`) REFERENCES `student`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
