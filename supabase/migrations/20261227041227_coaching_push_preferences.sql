SET lock_timeout = '5s';
SET statement_timeout = '15s';

ALTER TABLE attendance.attendance_settings
    ADD COLUMN notification_mentor_checkin_enabled boolean NOT NULL DEFAULT true,
    ADD COLUMN notification_mentor_message_enabled boolean NOT NULL DEFAULT true,
    ADD COLUMN notification_mentor_research_edit_enabled boolean NOT NULL DEFAULT true;

ALTER TABLE attendance.notification_events
    DROP CONSTRAINT notification_events_category_check,
    ADD CONSTRAINT notification_events_category_check CHECK (category IN (
        'rulebook_published', 'host_nudge', 'round_update', 'round_result', 'room_deleted',
        'workout_reminder', 'push_test', 'mentor_message', 'mentor_research_edit',
        'mentor_checkin'
    ));
