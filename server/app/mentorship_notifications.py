from uuid import uuid4

from sqlalchemy import case, or_, select, update

from .database import (
    attendanceSetting,
    exerciseItem,
    mentorRelationship,
    notificationEvent,
    notificationInbox,
    notificationOutbox,
    pushDevice,
    sharedExerciseItem,
    userAccount,
    userCredential,
)
from .security import utc_now

coaching_push_fields = {
    'mentor_checkin': 'notification_mentor_checkin_enabled',
    'mentor_message': 'notification_mentor_message_enabled',
    'mentor_research_edit': 'notification_mentor_research_edit_enabled',
}
coaching_notification_categories = tuple(coaching_push_fields)


def coaching_push_enabled(database, user_id, category):
    field = getattr(attendanceSetting, coaching_push_fields[category])
    return database.scalar(select(field).where(attendanceSetting.user_id == user_id))


def cancel_disabled_coaching_pushes(database, user_id, settings):
    disabled = [category for category, field in coaching_push_fields.items()
                if settings.get(field) is False]
    if not disabled:
        return
    event_ids = select(notificationEvent.event_id).where(
        notificationEvent.recipient_user_id == user_id,
        notificationEvent.category.in_(disabled),
    )
    database.execute(update(notificationOutbox).where(
        notificationOutbox.event_id.in_(event_ids),
        notificationOutbox.status.in_(['queued', 'processing']),
    ).values(status='cancelled', last_error='coaching_push_disabled'))


def lock_coaching_accounts(database, owner_user_id):
    relationship = database.scalar(select(mentorRelationship).where(
        mentorRelationship.apprentice_user_id == owner_user_id,
        mentorRelationship.ended_at.is_(None),
    ))
    user_ids = {owner_user_id}
    if relationship:
        user_ids.add(relationship.mentor_user_id)
    # Lock in the same order as messages and registration before locking notes or sessions.
    database.scalars(select(userAccount).where(userAccount.user_id.in_(user_ids))
                     .order_by(userAccount.user_id).with_for_update()).all()
    return relationship.relationship_uuid if relationship else None


def create_coaching_notification(
    database, relationship, sender_user_id, category, event_key, payload, *, title, body,
):
    recipient_user_id = (relationship.apprentice_user_id
                         if sender_user_id == relationship.mentor_user_id
                         else relationship.mentor_user_id)
    recipient_uuid = database.scalar(select(userAccount.user_uuid).join(userCredential).where(
        userAccount.user_id == recipient_user_id, userCredential.is_active.is_(True),
    ))
    if not recipient_uuid or relationship.ended_at is not None:
        return
    event = notificationEvent(
        event_uuid=str(uuid4()), event_key=event_key, recipient_user_id=recipient_user_id,
        sender_user_id=sender_user_id, category=category,
        title=title, body=body,
        payload={'relationship_uuid': relationship.relationship_uuid, 'user_uuid': recipient_uuid,
                 'role': 'mentor' if recipient_user_id == relationship.mentor_user_id else 'apprentice',
                 **payload},
        created_at=utc_now(),
    )
    database.add(event)
    database.flush()
    database.add(notificationInbox(event_id=event.event_id, user_id=recipient_user_id))
    if not coaching_push_enabled(database, recipient_user_id, category):
        return
    device_ids = database.scalars(select(pushDevice.device_id).where(
        pushDevice.user_id == event.recipient_user_id, pushDevice.active.is_(True),
    ))
    database.add_all(notificationOutbox(
        event_id=event.event_id, device_id=device_id,
        next_attempt_at=event.created_at, created_at=event.created_at,
    ) for device_id in device_ids)


def notify_mentor_checkin(database, apprentice, session, relationship_uuid):
    if relationship_uuid is None:
        return
    relationship = database.scalar(select(mentorRelationship).where(
        mentorRelationship.relationship_uuid == relationship_uuid,
        mentorRelationship.apprentice_user_id == apprentice.user_id,
        mentorRelationship.ended_at.is_(None),
    ).with_for_update().execution_options(populate_existing=True))
    if relationship is None:
        return
    name = apprentice.display_name
    create_coaching_notification(
        database, relationship, apprentice.user_id, 'mentor_checkin',
        f'mentor-checkin:{session.session_uuid}',
        {'target': 'report',
         'workout_date': session.workout_date.isoformat(),
         'title_en': 'Workout check-in',
         'body_en': f'{name or "Your member"} checked in for a workout.'},
        title='회원 운동 인증',
        body=f'{name + "님" if name else "회원님"}이 운동 인증을 완료했습니다.',
    )


def notify_coaching_message(database, relationship, message):
    create_coaching_notification(
        database, relationship, message.sender_user_id, 'mentor_message',
        f'mentor-message:{message.message_id}',
        {'target': 'messages', 'message_id': message.message_id,
         'title_en': 'New coaching message',
         'body_en': 'A new message has arrived in your coaching conversation.'},
        title='새 코칭 메시지', body='코칭 대화에 새 메시지가 도착했습니다.',
    )


def notify_research_edit(database, record, editor_user_id, relationship_uuid):
    if relationship_uuid is None:
        return
    relationship = database.scalar(select(mentorRelationship).where(
        mentorRelationship.relationship_uuid == relationship_uuid,
        mentorRelationship.apprentice_user_id == record.user_id,
        mentorRelationship.ended_at.is_(None),
    ).execution_options(populate_existing=True))
    if relationship is None or editor_user_id not in {
        relationship.mentor_user_id, relationship.apprentice_user_id,
    }:
        return
    exercise_source = 'shared' if record.shared_exercise_id is not None else 'custom'
    exercise_id = record.shared_exercise_id if exercise_source == 'shared' else record.exercise_id
    exercise = database.get(sharedExerciseItem if exercise_source == 'shared' else exerciseItem, exercise_id)
    create_coaching_notification(
        database, relationship, editor_user_id, 'mentor_research_edit',
        f'mentor-research:{record.record_id}:{record.revision}',
        {'target': 'research' if editor_user_id == record.user_id else 'own_research',
         'record_id': record.record_id, 'revision': record.revision,
         'exercise_source': exercise_source, 'exercise_id': exercise_id,
         'exercise_name': exercise.name if exercise else '연구일지',
         'title_en': 'Technique note update',
         'body_en': 'A coaching technique note was updated. Open the app to review the changes.'},
        title='연구일지 수정 알림', body='코칭 연구일지가 수정되었습니다. 변경 내용을 확인해 주세요.',
    )


def mark_coaching_message_notifications_read(database, relationship, user_id, message_id):
    event_ids = select(notificationEvent.event_id).where(
        notificationEvent.recipient_user_id == user_id,
        notificationEvent.category == 'mentor_message',
        notificationEvent.payload['relationship_uuid'].as_string() == relationship.relationship_uuid,
        notificationEvent.payload['message_id'].as_integer() <= message_id,
    )
    database.execute(update(notificationInbox).where(
        notificationInbox.user_id == user_id, notificationInbox.read_at.is_(None),
        notificationInbox.event_id.in_(event_ids),
    ).values(read_at=utc_now()))


def active_coaching_relationship_uuids(user_id):
    counterpart_id = case(
        (mentorRelationship.mentor_user_id == user_id, mentorRelationship.apprentice_user_id),
        else_=mentorRelationship.mentor_user_id,
    )
    return select(mentorRelationship.relationship_uuid).join(
        userCredential, userCredential.user_id == counterpart_id,
    ).where(
        or_(mentorRelationship.mentor_user_id == user_id,
            mentorRelationship.apprentice_user_id == user_id),
        mentorRelationship.ended_at.is_(None), userCredential.is_active.is_(True),
    )


def coaching_notification_feed(database, user_id, after_id):
    # Older clients poll this endpoint to schedule local alerts. Never replay server pushes.
    return {
        'notifications': [], 'cursor': after_id, 'has_more': False,
        'active_relationship_uuids': list(database.scalars(active_coaching_relationship_uuids(user_id))),
    }
