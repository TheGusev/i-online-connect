-- 049: истории официального сообщества «Я Онлайн» видны всем.
-- is_broadcast: история видна всем активным пользователям (не только контактам автора).
-- source_post_id: карточка доски, из которой сделана история; при удалении карточки становится NULL,
-- и фоновое задание скрывает такую историю.
ALTER TABLE story_posts
  ADD COLUMN IF NOT EXISTS is_broadcast boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS source_post_id uuid REFERENCES space_posts(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS story_posts_source_post
  ON story_posts(source_post_id) WHERE source_post_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS story_posts_broadcast_created
  ON story_posts(created_at DESC) WHERE is_broadcast;
