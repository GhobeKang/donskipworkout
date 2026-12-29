import useCursorFeed from './useCursorFeed';

export default function useMentorshipFeed(path, item_key, on_unauthorized, prepend_pages = false) {
  return useCursorFeed(path, item_key, on_unauthorized, {
    prepend_pages, refresh_event: 'coaching-notifications-updated',
  });
}
