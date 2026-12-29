import { useEffect } from 'react';
import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { clear_legacy_coaching_notifications, is_coaching_push } from '../_lib/coachingNotifications';

export default function useCoachingNotifications(user_uuid) {
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return undefined;
    let disposed = false;
    let listener;
    clear_legacy_coaching_notifications().catch((error) => {
      console.error('[COACHING_LOCAL_NOTIFICATION_CLEAR_ERROR]', error.name || 'Error');
    });
    PushNotifications.addListener('pushNotificationReceived', ({ data }) => {
      if (disposed || !is_coaching_push(data) || data.user_uuid !== user_uuid) return;
      if (data.category === 'mentor_research_edit') window.dispatchEvent(new Event('coaching-research-updated'));
      window.dispatchEvent(new Event('coaching-notifications-updated'));
    }).then((registered_listener) => {
      if (disposed) registered_listener.remove();
      else listener = registered_listener;
    }).catch((error) => console.error('[PUSH_RECEIVE_LISTENER_ERROR]', error.message || 'unknown'));
    return () => {
      disposed = true;
      listener?.remove();
    };
  }, [user_uuid]);
}
