import useCursorFeed from '../../_hooks/useCursorFeed';
import { useLanguage } from '../../_hooks/useLanguage';
import { exercise_label } from '../../_lib/i18n';
import RequestState from '../ui/RequestState';
import ResearchNoteContent from '../workout/ResearchNoteContent';
import ResearchRevisionHistory from '../workout/ResearchRevisionHistory';
import styles from './ResearchRecordList.module.css';

export default function ResearchRecordList({ on_unauthorized, timezone }) {
  const { t, language } = useLanguage();
  const feed = useCursorFeed('/exercises/research-records', 'records', on_unauthorized, {
    refresh_event: 'coaching-research-updated',
  });
  const date_formatter = new Intl.DateTimeFormat(language === 'en' ? 'en-US' : 'ko-KR', {
    timeZone: timezone, year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  });

  return <section className={styles.researchList} aria-label={t('연구 목록')}>
    {feed.items.length > 0 && <>
      <div className="recentHeading"><h2>{t('전체 기간')}</h2><span>{t('최근 작성순')}</span></div>
      <ol className="exerciseResearchList">
        {feed.items.map((record) => <li key={record.record_id}>
          <div className="exerciseResearchRecordHeading">
            <h3>{exercise_label(record, language)}</h3>
            <time dateTime={record.created_at}>{date_formatter.format(new Date(record.created_at))}</time>
          </div>
          <ResearchNoteContent record={record} />
          {record.revision > 1 && <ResearchRevisionHistory
            path={`/exercises/${record.exercise_source}/${record.exercise_id}/research-records/${record.record_id}/revisions`}
            revision={record.revision} on_unauthorized={on_unauthorized} />}
        </li>)}
      </ol>
    </>}
    <RequestState loading={feed.loading} error={feed.error} on_retry={feed.can_retry ? feed.load_more : undefined} />
    {!feed.loading && !feed.error && feed.items.length === 0 && <p className="emptyState">
      {t('아직 연구 기록이 없습니다. 운동 화면에서 종목의 ‘연구 기록’을 열어 메모를 남겨 보세요.')}
    </p>}
    {feed.next_cursor && !feed.loading && !feed.error &&
      <button type="button" className="textButton" onClick={feed.load_more}>{t('더 보기')}</button>}
  </section>;
}
