-- 오늘의 말씀 아래 채팅(src/lib/readingChat.ts). 이 레포는 마이그레이션 대신 raw SQL 을 한 번 돌린다.
-- Blob 저장소가 public 이라(비공개 access 불가) 묵상·기도 대화는 DB 에 둔다 (2026-12-29).
CREATE TABLE IF NOT EXISTS reading_chats (
  id varchar(64) PRIMARY KEY,
  data jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
