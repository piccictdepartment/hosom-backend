-- CreateTable
CREATE TABLE `live_classes` (
    `id` VARCHAR(36) NOT NULL,
    `course_id` VARCHAR(191) NOT NULL,
    `academic_period_id` VARCHAR(191) NULL,
    `host_id` VARCHAR(191) NOT NULL,
    `title` VARCHAR(200) NOT NULL,
    `agenda` TEXT NULL,
    `instructions` TEXT NULL,
    `starts_at` DATETIME(3) NOT NULL,
    `duration_minutes` INTEGER NOT NULL DEFAULT 60,
    `platform` VARCHAR(60) NOT NULL DEFAULT 'Online classroom',
    `meeting_url` VARCHAR(500) NULL,
    `recording_url` VARCHAR(500) NULL,
    `status` ENUM('DRAFT', 'SCHEDULED', 'COMPLETED', 'CANCELLED') NOT NULL DEFAULT 'SCHEDULED',
    `cancel_reason` VARCHAR(500) NULL,
    `published_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `live_classes_course_starts_idx`(`course_id`, `starts_at`),
    INDEX `live_classes_host_status_idx`(`host_id`, `status`),
    INDEX `live_classes_academic_period_idx`(`academic_period_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `live_class_attendance` (
    `id` VARCHAR(36) NOT NULL,
    `live_class_id` VARCHAR(36) NOT NULL,
    `student_id` VARCHAR(36) NOT NULL,
    `status` ENUM('PRESENT', 'LATE', 'ABSENT', 'EXCUSED') NOT NULL DEFAULT 'PRESENT',
    `joined_at` DATETIME(3) NULL,
    `note` VARCHAR(255) NULL,
    `recorded_by_id` VARCHAR(191) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `live_class_attendance_student_idx`(`student_id`),
    UNIQUE INDEX `live_class_attendance_unique`(`live_class_id`, `student_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `material_progress` (
    `id` VARCHAR(36) NOT NULL,
    `material_id` VARCHAR(191) NOT NULL,
    `student_id` VARCHAR(36) NOT NULL,
    `completed_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `material_progress_student_idx`(`student_id`),
    UNIQUE INDEX `material_progress_unique`(`material_id`, `student_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `live_classes` ADD CONSTRAINT `live_classes_course_id_fkey` FOREIGN KEY (`course_id`) REFERENCES `courses`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `live_classes` ADD CONSTRAINT `live_classes_academic_period_id_fkey` FOREIGN KEY (`academic_period_id`) REFERENCES `academic_periods`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `live_classes` ADD CONSTRAINT `live_classes_host_id_fkey` FOREIGN KEY (`host_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `live_class_attendance` ADD CONSTRAINT `live_class_attendance_live_class_id_fkey` FOREIGN KEY (`live_class_id`) REFERENCES `live_classes`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `live_class_attendance` ADD CONSTRAINT `live_class_attendance_student_id_fkey` FOREIGN KEY (`student_id`) REFERENCES `student`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `live_class_attendance` ADD CONSTRAINT `live_class_attendance_recorded_by_id_fkey` FOREIGN KEY (`recorded_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `material_progress` ADD CONSTRAINT `material_progress_material_id_fkey` FOREIGN KEY (`material_id`) REFERENCES `learning_materials`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `material_progress` ADD CONSTRAINT `material_progress_student_id_fkey` FOREIGN KEY (`student_id`) REFERENCES `student`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

