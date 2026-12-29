import { useLanguage } from '../../_hooks/useLanguage';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import useApiResource from '../../_hooks/useApiResource';
import useCoachingNotifications from '../../_hooks/useCoachingNotifications';
import useNotificationInbox from '../../_hooks/useNotificationInbox';
import { notification_destination } from '../../_lib/notificationNavigation';
import { api_request } from '../../_lib/api';
import { enable_push_notifications, refresh_push_registration } from '../../_lib/pushNotifications';
import { is_coaching_push, queue_coaching_notification_open, take_coaching_notification_open } from '../../_lib/coachingNotifications';
import BottomNavigation from '../layout/BottomNavigation';
import StatusBar from '../layout/StatusBar';
import NotificationInbox from '../notifications/NotificationInbox';
import CheckinScreen from '../screens/CheckinScreen';
import RecordsScreen from '../screens/RecordsScreen';
import SettingsScreen from '../screens/SettingsScreen';
import TodayScreen from '../screens/TodayScreen';
import WorkoutLogScreen from '../screens/WorkoutLogScreen';
import WorkoutRecordScreen from '../screens/WorkoutRecordScreen';
import WorkoutScreen from '../screens/WorkoutScreen';
import ChallengeScreen from '../challenge/ChallengeScreen';
import MentorshipScreen from '../mentorship/MentorshipScreen';
import ExerciseResearchModal from '../workout/ExerciseResearchModal';
import RequestState from '../ui/RequestState';
import Toast from '../ui/Toast';
import LanguageSelector from '../settings/LanguageSelector';
import AccountDeletionForm from '../account/AccountDeletionForm';
import SafetySettings from '../safety/SafetySettings';
import { CommunityGate, LegalDocuments } from '../legal/CommunityPolicy';
import HelpProvider from '../help/HelpProvider';
import HelpLink from '../help/HelpLink';
import OnboardingReminder from '../onboarding/OnboardingReminder';

export default function AuthenticatedApp({ user, on_unauthorized, on_logout, on_account_deleted, onboarding, onboarding_pending, onboarding_error, on_resume_onboarding }) {
  const { t, language, localize_message } = useLanguage();
  const [current_view, set_current_view] = useState('today');
  const [record_navigation, set_record_navigation] = useState(null);
  const [selected_workout_record, set_selected_workout_record] = useState(null);
  const [revision, set_revision] = useState(0);
  const [today_revision, set_today_revision] = useState(0);
  const [exercise_catalog_revision, set_exercise_catalog_revision] = useState(0);
  const [exercise_research_revision, set_exercise_research_revision] = useState(0);
  const [coaching_navigation, set_coaching_navigation] = useState(null);
  const [coaching_research, set_coaching_research] = useState(null);
  const [notifications_open, set_notifications_open] = useState(false);
  const [challenge_navigation, set_challenge_navigation] = useState(null);
  const notification_inbox = useNotificationInbox({ user_uuid: user.user_uuid, is_open: notifications_open, on_unauthorized });
  useCoachingNotifications(user.user_uuid);
  const last_saved_timer_revision = useRef('');
  const [pending, set_pending] = useState(false);
  const [toast_message, set_toast_message] = useState('');
  const [mutation_error, set_mutation_error] = useState('');
  const mutation_controller = useRef(null);
  const workout_log_ref = useRef(null);
  const checkin_preparing_ref = useRef(false);
  const today = useApiResource('/today', `${revision}:${today_revision}`, on_unauthorized);
  const settings = useApiResource('/settings', revision, on_unauthorized);
  const options = useApiResource('/settings/options', revision, on_unauthorized);
  const refresh_data = () => set_revision((value) => value + 1);
  const refresh_today = () => set_today_revision((value) => value + 1);
  const refresh_exercise_catalog = () => set_exercise_catalog_revision((value) => value + 1);
  const refresh_exercise_research = () => set_exercise_research_revision((value) => value + 1);
  const open_notification_destination = useCallback((notification, destination) => {
    if (!destination) return;
    set_notifications_open(false);
    set_mutation_error('');
    set_record_navigation(null);
    set_selected_workout_record(null);
    set_coaching_research(destination.research || null);
    set_coaching_navigation(destination.coaching || null);
    if (notification.category === 'room_deleted') {
      const next_url = new URL(window.location.href);
      next_url.searchParams.delete('room');
      window.history.replaceState({}, '', next_url);
    }
    set_challenge_navigation(destination.view === 'challenge'
      ? { room_uuid: destination.room_uuid, notification_uuid: notification.notification_uuid } : null);
    if (destination.research || destination.coaching?.target === 'research') set_exercise_research_revision((value) => value + 1);
    set_current_view(destination.view);
  }, []);
  useEffect(() => {
    const research_updated = () => set_exercise_research_revision((value) => value + 1);
    const open_coaching_notification = () => {
      const notification = take_coaching_notification_open(user.user_uuid);
      if (!notification) return;
      open_notification_destination(notification, notification_destination(notification));
      api_request(`/notifications/inbox/${notification.notification_uuid}/read`, { method: 'PUT', body: {} }).then(() => {
        window.dispatchEvent(new Event('notification-inbox-changed'));
      }).catch((error) => {
        if (error.status === 401) on_unauthorized();
        else console.error('[COACHING_NOTIFICATION_READ_ERROR]', error.status || error.name);
      });
    };
    window.addEventListener('coaching-notification-open', open_coaching_notification);
    window.addEventListener('coaching-research-updated', research_updated);
    open_coaching_notification();
    return () => {
      window.removeEventListener('coaching-notification-open', open_coaching_notification);
      window.removeEventListener('coaching-research-updated', research_updated);
    };
  }, [user.user_uuid, on_unauthorized, open_notification_destination]);
  useEffect(() => {
    // Drop retired location requests without changing manual timer actions or records.
    try {
      localStorage.removeItem(`workout_arrival_pending_${user.user_uuid}`);
      localStorage.removeItem(`workout_departure_pending_${user.user_uuid}`);
    } catch (error) {
      console.error('[RETIRED_LOCATION_REQUEST_CLEANUP_ERROR]', error.name);
    }
  }, [user.user_uuid]);
  useEffect(() => {
    const refresh_saved_time = ({ detail }) => {
      if (detail?.status !== 'finished') return;
      const saved_timer_revision = `${detail.timer_uuid}:${detail.revision}`;
      if (last_saved_timer_revision.current === saved_timer_revision) return;
      last_saved_timer_revision.current = saved_timer_revision;
      set_revision((value) => value + 1);
    };
    window.addEventListener('workout-timer-updated', refresh_saved_time);
    return () => {
      window.removeEventListener('workout-timer-updated', refresh_saved_time);
    };
  }, []);
  useEffect(() => {
    const search_params = new URLSearchParams(window.location.search);
    if (search_params.has('invite') || search_params.has('room')) set_current_view('challenge');
  }, []);
  useEffect(() => {
    if (onboarding?.required) return undefined;
    let disposed = false;
    enable_push_notifications({user_uuid: user.user_uuid, language, request_permission: false}).catch((error) => {
      if (disposed) return;
      if (error.status === 401) on_unauthorized();
      else set_toast_message(localize_message(error.message || '푸시 기기 등록에 실패했습니다.'));
    });
    return () => { disposed = true; };
  }, [user.user_uuid, language, localize_message, on_unauthorized, onboarding?.required]);
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return undefined;
    let listener;
    let disposed = false;
    PushNotifications.addListener('pushNotificationActionPerformed', ({ notification }) => {
      if (is_coaching_push(notification.data)) {
        queue_coaching_notification_open(notification);
        return;
      }
      const room_uuid = notification.data?.room_uuid;
      if (!room_uuid) {
        if (notification.data?.category === 'workout_reminder') {
          const next_url = new URL(window.location.href);
          next_url.searchParams.delete('room');
          window.history.replaceState({}, '', next_url);
          set_current_view('today');
          set_revision((value) => value + 1);
        }
        return;
      }
      const next_url = new URL(window.location.href);
      next_url.searchParams.set('room', room_uuid);
      window.history.replaceState({}, '', next_url);
      set_current_view('challenge');
    }).then((registered_listener) => {
      if (disposed) registered_listener.remove();
      else listener = registered_listener;
    }).catch((error) => console.error('[PUSH_ACTION_LISTENER_ERROR]', error.message || 'unknown'));
    return () => {
      disposed = true;
      listener?.remove();
    };
  }, []);
  useEffect(() => { window.scrollTo({ top: 0, behavior: 'instant' }); }, [current_view]);
  useEffect(() => () => mutation_controller.current?.abort(), []);
  useEffect(() => {
    const refresh_on_resume = () => {
      if (document.visibilityState !== 'visible') return;
      set_revision((value) => value + 1);
      if (!onboarding?.required) refresh_push_registration({user_uuid: user.user_uuid, language}).catch((error) => {
        console.error('[PUSH_REGISTRATION_ERROR]', error.message || 'unknown');
      });
    };
    document.addEventListener('visibilitychange', refresh_on_resume);
    window.addEventListener('online', refresh_on_resume);
    return () => {
      document.removeEventListener('visibilitychange', refresh_on_resume);
      window.removeEventListener('online', refresh_on_resume);
    };
  }, [user.user_uuid, language, onboarding?.required]);
  useEffect(() => {
    if (!toast_message) return undefined;
    const toast_timer = setTimeout(() => set_toast_message(''), 4500);
    return () => clearTimeout(toast_timer);
  }, [toast_message]);

  const mutate = async (path, method, body, success_message) => {
    if (mutation_controller.current) return false;
    const controller = new AbortController();
    mutation_controller.current = controller;
    set_pending(true);
    set_mutation_error('');
    try {
      await api_request(path, { method, body, signal: controller.signal });
      if (controller.signal.aborted) return false;
      refresh_data();
      set_toast_message(success_message);
      return true;
    } catch (error) {
      if (controller.signal.aborted) return false;
      if (error.status === 401) on_unauthorized();
      else { set_mutation_error(error.message); refresh_data(); }
      return false;
    } finally {
      mutation_controller.current = null;
      if (!controller.signal.aborted) set_pending(false);
    }
  };
  const act_today = (action, note) => mutate('/sessions/today/actions', 'POST', {
    action, ...(note !== undefined ? { note } : {}),
  }, { go: t("출발로 기록했습니다."), snooze: t("30분 뒤로 미뤘습니다."), manual: t("출석을 완료했습니다."), rest: t("오늘을 휴식으로 기록했습니다.") }[action]);
  const logout = async () => {
    if (mutation_controller.current) return;
    const controller = new AbortController();
    mutation_controller.current = controller;
    set_pending(true);
    let logout_message = t("모든 기기에서 로그아웃했습니다.");
    try {
      await api_request('/auth/logout', { method: 'POST', body: {}, signal: controller.signal });
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error.status !== 401) logout_message = t("이 화면에서 로그아웃했습니다. 서버 연결 실패로 다른 기기의 로그인은 남아 있을 수 있습니다.");
    } finally {
      mutation_controller.current = null;
      if (!controller.signal.aborted) on_logout(logout_message);
    }
  };
  const navigate_to = async (view, { coaching = null, challenge = null } = {}) => {
    if (pending || checkin_preparing_ref.current) return false;
    set_mutation_error('');
    if (view === 'checkin') {
      checkin_preparing_ref.current = true;
      set_pending(true);
      try {
        if (!workout_log_ref.current || !today.data?.workout_date) {
          throw new Error(t('오늘 운동 기록을 불러오는 중입니다. 잠시 후 다시 시도해 주세요.'));
        }
        await workout_log_ref.current.prepare_checkin(today.data.workout_date);
      } catch (error) {
        set_mutation_error(error.message);
        return false;
      } finally {
        checkin_preparing_ref.current = false;
        set_pending(false);
      }
    }
    set_record_navigation(null);
    set_coaching_navigation(coaching);
    set_coaching_research(null);
    set_challenge_navigation(challenge);
    set_selected_workout_record(null);
    set_current_view(view);
    return true;
  };
  const open_workout_record = (record) => {
    if (pending) return;
    set_mutation_error('');
    set_record_navigation({ workout_date: record.workout_date, session_uuid: record.session_uuid, return_view: current_view });
    set_selected_workout_record(record);
    set_current_view('record-detail');
  };
  const today_pending = pending || today.loading || Boolean(today.error);
  return <HelpProvider user_uuid={user.user_uuid} on_unauthorized={on_unauthorized}
    has_completed_checkin={today.data?.session?.session_status === 'completed' || today.data?.weekly_attendance?.completed_count > 0 || Boolean(today.data?.memory)}
    navigation_pending={pending} on_navigate={(view) => current_view === view ? true : navigate_to(view)}><div className={current_view === 'today' ? 'phoneShell dashboardShell' : 'phoneShell'}>
    <StatusBar on_open_settings={() => navigate_to('settings')} settings_active={current_view === 'settings'} disabled={pending}
      on_open_notifications={() => set_notifications_open(true)} unread_count={notification_inbox.unread_count} notifications_open={notifications_open} />
    <main className="appContent" aria-busy={pending}>
      {onboarding?.required && ['today', 'settings'].includes(current_view) && <OnboardingReminder pending={onboarding_pending} error={onboarding_error} on_resume={on_resume_onboarding} />}
      {mutation_error && <div className="requestState" role="alert"><p>{localize_message(mutation_error)}</p><button className="textButton" onClick={() => set_mutation_error('')}>{t("닫기")}</button></div>}
      {(current_view === 'today' || current_view === 'checkin') && <>
        <RequestState loading={today.loading} error={today.error} on_retry={refresh_data} />
        {today.data && (current_view === 'today'
          ? <TodayScreen user_uuid={user.user_uuid} data={today.data} pending={today_pending} revision={`${revision}:${today_revision}`} on_unauthorized={on_unauthorized} on_action={act_today} on_checkin={() => navigate_to('checkin')} on_open_record={open_workout_record} on_open_records={() => navigate_to('record')} on_open_workout={() => navigate_to('workout')} on_open_settings={() => navigate_to('settings')} on_navigate={navigate_to} on_refresh={refresh_data} />
          : <CheckinScreen session={today.data.session} workout_date={today.data.workout_date} pending={today_pending} on_back={() => navigate_to('today')} on_open_workout={() => navigate_to('workout')} on_complete={(note) => act_today('manual', note)} on_unauthorized={on_unauthorized} on_photo_complete={(body) => mutate('/sessions/today/photo', 'POST', body, t("사진 인증을 저장했습니다."))} />)}
      </>}
      {current_view === 'record' && <RecordsScreen revision={revision} on_unauthorized={on_unauthorized} initial_tab={record_navigation ? 'list' : 'calendar'} initial_workout_date={record_navigation?.workout_date} focus_record_uuid={record_navigation?.session_uuid} on_open_record={open_workout_record} timezone={settings.data?.timezone || today.data?.timezone} />}
      {current_view === 'record-detail' && selected_workout_record && <WorkoutRecordScreen record={selected_workout_record} revision={revision} on_unauthorized={on_unauthorized}
        back_label={record_navigation?.return_view === 'today' ? t('오늘 화면으로 돌아가기') : t('운동 목록으로 돌아가기')}
        on_back={() => set_current_view(record_navigation?.return_view || 'record')} />}
      <WorkoutLogScreen ref={workout_log_ref} user_uuid={user.user_uuid} initial_workout_date={today.data?.workout_date} is_active={current_view === 'workout'} catalog_revision={exercise_catalog_revision} research_revision={exercise_research_revision} on_research_change={refresh_exercise_research} on_unauthorized={on_unauthorized} on_open_library={() => navigate_to('workout-library')} on_open_checkin={() => navigate_to('checkin')} on_saved={refresh_today} timezone={settings.data?.timezone || today.data?.timezone} />
      {current_view === 'workout-library' && <WorkoutScreen on_unauthorized={on_unauthorized} on_back={() => navigate_to('workout')} on_catalog_change={refresh_exercise_catalog} on_research_change={refresh_exercise_research} />}
      {current_view === 'challenge' && <CommunityGate on_unauthorized={on_unauthorized}><ChallengeScreen key={challenge_navigation?.notification_uuid || 'challenge-home'} initial_room_uuid={challenge_navigation?.room_uuid} user_uuid={user.user_uuid} is_active={current_view === 'challenge'} on_unauthorized={on_unauthorized} on_back={() => navigate_to('today')} on_open_mentorship={() => navigate_to('mentorship')} on_open_notifications={() => set_notifications_open(true)} /></CommunityGate>}
      {current_view === 'mentorship' && <CommunityGate on_unauthorized={on_unauthorized}><MentorshipScreen key={coaching_navigation?.notification_uuid || 'coaching-home'} initial_relationship_uuid={coaching_navigation?.relationship_uuid} initial_tab={coaching_navigation?.target} initial_role={coaching_navigation?.role} initial_workout_date={coaching_navigation?.workout_date} on_unauthorized={on_unauthorized} on_research_change={refresh_exercise_research} /></CommunityGate>}
      {coaching_research && <ExerciseResearchModal key={coaching_research.notification_uuid} exercise={coaching_research} on_change={refresh_exercise_research} on_close={() => set_coaching_research(null)} on_unauthorized={on_unauthorized} />}
      {current_view === 'settings' && <>
        <HelpLink entry />
        <div className="accountBar"><span>{user.display_name || t("운동 사용자")}{t("님")}</span><button className="quietButton" type="button" disabled={pending} onClick={logout}>{t("전체 기기 로그아웃")}</button></div>
        {(!settings.data || !options.data) && <article className="settingsCard"><LanguageSelector /></article>}
        <RequestState loading={settings.loading || options.loading} error={settings.error || options.error} on_retry={refresh_data} />
        {settings.data && options.data && <SettingsScreen key={JSON.stringify(settings.data)} data={settings.data} options={options.data} user_uuid={user.user_uuid} onboarding_required={onboarding?.required} pending={pending || settings.loading || options.loading} on_save={(body) => mutate('/settings', 'PUT', body, t("설정을 저장했습니다."))} />}
        <SafetySettings on_unauthorized={on_unauthorized} />
        <AccountDeletionForm user_uuid={user.user_uuid} on_deleted={on_account_deleted} />
        <footer><LegalDocuments compact /></footer>
      </>}
    </main>
    <BottomNavigation current_view={current_view === 'record-detail' ? 'record' : current_view} on_navigate={navigate_to} disabled={pending} />
    {notifications_open && <NotificationInbox inbox={notification_inbox} on_close={() => set_notifications_open(false)} on_open_notification={open_notification_destination} />}
    <Toast message={toast_message} />
  </div></HelpProvider>;
}
