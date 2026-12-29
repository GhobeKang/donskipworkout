import { LocalNotifications } from '@capacitor/local-notifications';
import { notification_destination } from './notificationNavigation';

const coaching_notification_source = 'donskipworkout-coaching-v1';
const uuid_pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
let pending_open = null;

export function is_coaching_push(data) {
  return ['mentor_checkin', 'mentor_message', 'mentor_research_edit'].includes(data?.category);
}

// Remove only local alerts left by the previous app version. Server pushes use the same channel.
export async function clear_legacy_coaching_notifications() {
  const owner = window.localStorage.getItem('coaching_notification_owner_uuid');
  if (!owner) return;
  const is_legacy = (item) => item.extra?.source === coaching_notification_source;
  const pending = await LocalNotifications.getPending();
  const notifications = pending.notifications.filter(is_legacy).map(({ id }) => ({ id }));
  if (notifications.length) await LocalNotifications.cancel({ notifications });
  const delivered = await LocalNotifications.getDeliveredNotifications();
  const legacy_items = delivered.notifications.filter(is_legacy);
  if (legacy_items.length) await LocalNotifications.removeDeliveredNotifications({ notifications: legacy_items });
  window.localStorage.removeItem('coaching_notification_cursor:' + owner);
  window.localStorage.removeItem('coaching_notification_owner_uuid');
}

export function queue_coaching_notification_open(notification) {
  const data = notification?.data;
  const extra = notification?.extra;
  let item;
  if (is_coaching_push(data)) {
    item = { ...data, notification_uuid: data.event_uuid };
    // FCM sends custom fields as strings, APNs preserves numeric fields.
    if (item.target === 'own_research' && typeof item.exercise_id === 'string'
        && /^\d+$/.test(item.exercise_id)) item.exercise_id = Number(item.exercise_id);
  } else if (extra?.source === coaching_notification_source) {
    item = { ...extra, category: extra.target === 'messages' ? 'mentor_message' : 'mentor_research_edit' };
  }
  if (!uuid_pattern.test(item?.user_uuid || '') || !notification_destination(item)) return;
  pending_open = item;
  window.dispatchEvent(new Event('coaching-notification-open'));
}

export function take_coaching_notification_open(user_uuid) {
  const notification = pending_open;
  pending_open = null;
  return notification?.user_uuid === user_uuid ? notification : null;
}
