'use client';

import { useEffect, useRef, useState } from 'react';
import { useSellerI18n } from '../../../i18n/SellerI18nProvider';
import { SellerIcon } from '../_kaida/SellerIcon';
import { voiceRecordingFor } from './voice-memory';
import styles from './voice-input.module.css';

// seller-voice-input §4.1 item 5 on «Черновики из текста»: where the list came from a recording — the source caption,
// the PO reminder (D-11) and, while this tab still holds the recording in memory, «Прослушать запись».
export function VoiceReviewSource({ inputId }: { inputId: string }) {
  const { t } = useSellerI18n();
  const [recording] = useState(() => voiceRecordingFor(inputId));
  const [playing, setPlaying] = useState(false);
  const player = useRef<{ audio: HTMLAudioElement; url: string } | null>(null);

  useEffect(() => () => {
    if (!player.current) return;
    player.current.audio.pause();
    URL.revokeObjectURL(player.current.url);
    player.current = null;
  }, []);

  function toggle() {
    if (!recording) return;
    if (!player.current) {
      const url = URL.createObjectURL(recording);
      const audio = new Audio(url);
      audio.addEventListener('ended', () => setPlaying(false));
      audio.addEventListener('pause', () => setPlaying(false));
      player.current = { audio, url };
    }
    const { audio } = player.current;
    if (playing) {
      audio.pause();
      return;
    }
    setPlaying(true);
    void audio.play().catch(() => setPlaying(false));
  }

  return (
    <section className={styles.voiceSource} data-testid="voice-review-source" aria-label={t('voice.reviewSource')}>
      <p className={styles.voiceSourceTitle}><SellerIcon name="mic" size={16} />{t('voice.reviewSource')}</p>
      <p className={styles.voiceReminder} role="note" data-testid="voice-review-reminder">{t('voice.reviewReminder')}</p>
      {recording && (
        <button type="button" className={`btn btn-o ${styles.listen}`} aria-pressed={playing} onClick={toggle} data-testid="voice-review-listen">
          <SellerIcon name={playing ? 'stop' : 'play'} size={20} />{t(playing ? 'voice.listenStop' : 'voice.listen')}
        </button>
      )}
    </section>
  );
}
