ALTER TABLE institutional_events ADD COLUMN spoc_user_id VARCHAR(191) NULL;
CREATE INDEX institutional_events_spoc_user_id_idx ON institutional_events (spoc_user_id);
ALTER TABLE institutional_events ADD CONSTRAINT institutional_events_spoc_user_id_fkey FOREIGN KEY (spoc_user_id) REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE event_attachments (
  id VARCHAR(36) NOT NULL PRIMARY KEY,
  event_id VARCHAR(36) NOT NULL,
  storage_key VARCHAR(255) NOT NULL,
  original_name VARCHAR(255) NOT NULL,
  mime_type VARCHAR(120) NOT NULL,
  size_bytes INT NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX event_attachments_event_id_idx (event_id),
  CONSTRAINT event_attachments_event_id_fkey FOREIGN KEY (event_id) REFERENCES institutional_events(id) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
