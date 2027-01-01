'use client';

import { useEffect, useState } from 'react';
import {
  dayScheduleSchema,
  hasAnyKnownDay,
  MAX_INTERVALS_PER_DAY,
  WEEKDAYS,
  type DaySchedule,
  type OpeningHours,
  type Weekday,
} from '@/modules/locations/hours/opening-hours';
import { formatInterval, scheduleKey } from '@/modules/locations/hours/opening-hours-view';
import type { PointContactView } from '@/modules/locations/details/point-details.contract';
import type { OtpChannel, OtpChannelsCapabilities, OtpDeliveryReceipt } from '@/modules/identity/delivery/otp-delivery';
import { useSellerI18n } from '@/i18n/SellerI18nProvider';
import type { MessageKey } from '@/i18n/keys';
import { ErrorLine, Ic } from '../_kaida/ui';
import { SellerIcon } from '../_kaida/SellerIcon';
import frame from '../_kaida/seller-screen.module.css';
import desktop from './seller-desktop.module.css';
import { canonicalPhone, contactChips, formatLoginPhone, formatPhone, holdsLoginNumber, type ContactsDraft } from './contact-chips';
import { TelegramContactBlock } from './TelegramContactBlock';

export type { ContactsDraft };

const dayKey = (day: Weekday) => `hours.day.${day}` as MessageKey;

const WHATSAPP_ICON = '/kaida/icons/127a626f246aa48c4b8bc196e32e93a2.svg';

function ChannelLabel({ channel, htmlFor, label, badge }: { channel: 'phone' | 'whatsapp'; htmlFor: string; label: string; badge?: React.ReactNode }) {
  return (
    <div className={frame.pointChannelHead}>
      {/* eslint-disable-next-line @next/next/no-img-element -- mockup brand mark */}
      {channel === 'phone' ? <Ic name="phone" className="sm c2" /> : <img src={WHATSAPP_ICON} alt="" style={{ width: 20, height: 20, flex: 'none' }} />}
      <label htmlFor={htmlFor} style={{ marginRight: badge ? 'auto' : undefined }}>{label}</label>
      {badge}
    </div>
  );
}

function LoginNotice({ id, text }: { id: string; text: string }) {
  return (
    <div id={id} className={`banner info ${frame.pointNoticeBanner}`}>
      <Ic name="info" className="sm" style={{ color: 'var(--info)', flex: 'none', marginTop: 2 }} /><p className={`c ${frame.pointNoticeText}`}>{text}</p>
    </div>
  );
}

function Chip({ testId, label, icon, onClick, disabled }: { testId: string; label: string; icon?: string; onClick: () => void; disabled: boolean }) {
  return (
    <button type="button" className={`btn btn-o ${frame.hoursBtnSm}`} data-testid={testId} style={{ alignSelf: 'flex-start', textAlign: 'left' }} onClick={onClick} disabled={disabled}>
      {icon && <Ic name={icon} className="sm" />}{label}
    </button>
  );
}

// AI-S12A · Point · Contacts: both optional; a number is public only after it is confirmed (AI-S13).
export function PointContactsFields({ value, onChange, disabled, saved, loginPhone = null, telegram = true }: {
  value: ContactsDraft;
  onChange: (value: ContactsDraft) => void;
  disabled: boolean;
  saved?: { phone?: PointContactView | null; whatsapp?: PointContactView | null };
  // The owner's login number when known (contact-default): offered only through an explicit choice.
  loginPhone?: string | null;
  // seller-tg-contact §4.1: the Telegram link belongs to a Seller; before the first point creates the Seller there is none.
  telegram?: boolean;
}) {
  const { t } = useSellerI18n();
  const chips = contactChips(value, loginPhone);
  const phoneCanonical = canonicalPhone(value.phone);
  const whatsappCanonical = canonicalPhone(value.whatsapp);
  const phoneVerified = holdsLoginNumber(value.phone, loginPhone) || Boolean(saved?.phone?.verified && saved.phone.e164 === phoneCanonical);
  const whatsappVerified = holdsLoginNumber(value.whatsapp, loginPhone) || Boolean(saved?.whatsapp?.verified && saved.whatsapp.e164 === whatsappCanonical);
  const canCopyValidPhone = phoneCanonical !== null && value.whatsapp.trim() === '';
  const badge = (contact: PointContactView | null | undefined, draft: string) => holdsLoginNumber(draft, loginPhone)
    ? <span className={`${frame.pointBadge} ${frame.detailBadgeOk}`}><Ic name="check" />{t('pointDetails.numberVerified')}</span>
    : contact && contact.e164 === canonicalPhone(draft)
    ? contact.verified
      ? <span className={`${frame.pointBadge} ${frame.detailBadgeOk}`}><Ic name="check" />{t('pointDetails.numberVerified')}</span>
      : <span className={`${frame.pointBadge} ${frame.pointBadgeInfo}`}><Ic name="clock" />{t('pointDetails.waiting')}</span>
    : undefined;
  return (
    <>
      <div className={frame.pointSectionHead}>
        <h2 className="h3">{t('pointDetails.contacts')}</h2><span className={frame.cap}>{t('editor.optional')}</span>
      </div>
      <p className="c c2">{t('pointDetails.contactsHelp')}</p>
      <div className={desktop.fieldGrid2}>
        <div className="fld">
          <ChannelLabel channel="phone" htmlFor="point-phone" label={t('pointDetails.phone')} badge={badge(saved?.phone, value.phone)} />
          <input id="point-phone" className="inp" type="tel" inputMode="tel" autoComplete="tel" placeholder="+7 7XX XXX XX XX" value={value.phone} onChange={(event) => onChange({ ...value, phone: event.target.value })} disabled={disabled} aria-describedby={phoneCanonical ? 'point-phone-notice' : undefined} />
          {phoneCanonical && (
            <LoginNotice id="point-phone-notice" text={t(phoneVerified ? 'pointDetails.consequencePhone' : 'pointDetails.consequencePhonePending')} />
          )}
          {chips.loginNumber && loginPhone && <Chip testId="chip-login-number" label={t('pointDetails.useLoginNumber', { phone: formatLoginPhone(loginPhone) })} onClick={() => onChange({ ...value, phone: formatPhone(loginPhone) })} disabled={disabled} />}
        </div>
        <div className="fld">
          <ChannelLabel channel="whatsapp" htmlFor="point-whatsapp" label="WhatsApp" badge={badge(saved?.whatsapp, value.whatsapp)} />
          <input id="point-whatsapp" className="inp" type="tel" inputMode="tel" placeholder="+7 7XX XXX XX XX" value={value.whatsapp} onChange={(event) => onChange({ ...value, whatsapp: event.target.value })} disabled={disabled} aria-describedby={whatsappCanonical ? 'point-whatsapp-notice' : undefined} />
          {whatsappCanonical && (
            <LoginNotice id="point-whatsapp-notice" text={t(whatsappVerified ? 'pointDetails.consequenceWhatsapp' : 'pointDetails.consequenceWhatsappPending')} />
          )}
          {canCopyValidPhone && <Chip testId="chip-same-phone" icon="copy" label={t('pointDetails.copyFromPhone')} onClick={() => onChange({ ...value, whatsapp: value.phone.trim() })} disabled={disabled} />}
        </div>
      </div>
      {/* seller-tg-contact: only through the KAIDA bot (D-1 = A); this point shows it by its own switch (D-2 = A). */}
      {telegram && <TelegramContactBlock linked={value.telegramLinked} onLinkedChange={(telegramLinked) => onChange({ ...value, telegramLinked })} disabled={disabled} />}
      <p className="c">{t('pointDetails.withoutContacts')}</p>
    </>
  );
}

type EditorKind = 'intervals' | '24h' | 'closed' | 'unset';
type GroupEdit = { days: Weekday[]; original: Weekday[]; kind: EditorKind; intervals: { open: string; close: string }[] };

const WEEKDAYS_ONLY: Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri'];

// Days that share one identical schedule, in week order; a group need not be consecutive (Пн, Ср, Пт).
function scheduleGroups(hours: OpeningHours): { days: Weekday[]; schedule: DaySchedule }[] {
  const groups: { days: Weekday[]; schedule: DaySchedule }[] = [];
  for (const day of WEEKDAYS) {
    const key = scheduleKey(hours.days[day]);
    const group = groups.find((item) => scheduleKey(item.schedule) === key);
    if (group) group.days.push(day);
    else groups.push({ days: [day], schedule: hours.days[day] });
  }
  return groups;
}

// «ПН–ПТ», «ПН, СР, ПТ», «СБ»: consecutive runs as a range, the rest one by one.
function daysLabel(days: Weekday[], dayName: (day: Weekday) => string): string {
  const indexes = days.map((day) => WEEKDAYS.indexOf(day)).sort((a, b) => a - b);
  const runs: number[][] = [];
  for (const index of indexes) {
    const last = runs.at(-1);
    if (last && index === last[last.length - 1]! + 1) last.push(index);
    else runs.push([index]);
  }
  return runs.map((run) => (run.length >= 3
    ? `${dayName(WEEKDAYS[run[0]!]!)}–${dayName(WEEKDAYS[run.at(-1)!]!)}`
    : run.map((index) => dayName(WEEKDAYS[index]!)).join(', '))).join(', ');
}

function scheduleText(schedule: DaySchedule, t: ReturnType<typeof useSellerI18n>['t']): string {
  if (schedule.kind === 'closed') return t('hoursEditor.closed');
  if (schedule.kind === '24h') return t('hours.aroundTheClock');
  if (schedule.kind === 'unset') return t('hours.notSpecified');
  return schedule.intervals.map(formatInterval).join(', ');
}

function editedSchedule(edit: GroupEdit): DaySchedule | null {
  const candidate: DaySchedule = edit.kind === 'intervals' ? { kind: 'intervals', intervals: edit.intervals } : { kind: edit.kind } as DaySchedule;
  return dayScheduleSchema.safeParse(candidate).success ? candidate : null;
}

// Opening hours (point-contacts-hours §2, compact editor of seller-ai-text-real-parser §18): the week as a few grouped
// lines; a group opens one editor where the Seller picks days and enters shared hours once. Applying changes only the
// chosen days and says beforehand which other days it takes over; «Отмена» leaves the form as it was. Every supported
// schedule (24 h, overnight, up to three intervals, «выходной», «не указано») loads and saves unchanged.
export function OpeningHoursFields({ value, onChange, disabled, needsReview, sourceName }: {
  sourceName?: string | null;
  value: OpeningHours;
  onChange: (value: OpeningHours) => void;
  disabled: boolean;
  needsReview: boolean;
}) {
  const { t } = useSellerI18n();
  const dayName = (day: Weekday) => t(dayKey(day));
  const [edit, setEdit] = useState<GroupEdit | null>(null);
  const [announce, setAnnounce] = useState('');
  const groups = scheduleGroups(value);

  function open(days: Weekday[], schedule: DaySchedule | null) {
    setEdit({
      days: [...days],
      original: [...days],
      kind: schedule ? schedule.kind : 'intervals',
      intervals: schedule?.kind === 'intervals' ? schedule.intervals.map((interval) => ({ ...interval })) : [{ open: '', close: '' }],
    });
    setAnnounce('');
  }

  function toggleDay(day: Weekday) {
    if (!edit) return;
    setEdit({ ...edit, days: edit.days.includes(day) ? edit.days.filter((item) => item !== day) : [...edit.days, day] });
  }

  function apply() {
    if (!edit) return;
    const schedule = editedSchedule(edit);
    if (!schedule || edit.days.length === 0) return;
    const days = { ...value.days };
    for (const day of edit.days) days[day] = schedule;
    onChange({ ...value, days });
    setAnnounce(t('hoursEditor.applied', { days: daysLabel(edit.days, dayName) }));
    setEdit(null);
  }

  const candidate = edit ? editedSchedule(edit) : null;
  // Days the Seller is about to take over from another group, and days left out of the group being edited.
  const takenOver = edit ? edit.days.filter((day) => !edit.original.includes(day) && (!candidate || scheduleKey(value.days[day]) !== scheduleKey(candidate))) : [];
  const leftOut = edit ? edit.original.filter((day) => !edit.days.includes(day)) : [];
  const timesMissing = edit?.kind === 'intervals' && edit.intervals.some((interval) => !interval.open || !interval.close);

  return (
    <fieldset aria-describedby="hours-help" className={frame.pointFormFieldset}>
      <legend className="h3" style={{ padding: 0, marginBottom: 4 }}>{t('hours.label')}</legend>
      {sourceName && hasAnyKnownDay(value) && (
        <div className={`banner info ${frame.pointNoticeBanner}`} data-testid="hours-inherited-banner" style={{ alignItems: 'center' }}>
          <Ic name="copy" className="sm" style={{ color: 'var(--info)', flex: 'none' }} />
          <p className={`c ${frame.pointNoticeText}`} style={{ flex: 1 }}>{t('pointDetails.copiedFromShort', { name: sourceName })}</p>
          <button
            type="button"
            className={`btn btn-g sm ${frame.hoursRowBtn}`}
            disabled={disabled || edit !== null}
            data-testid="hours-inherited-edit"
            onClick={() => {
              const first = groups[0];
              if (first) open(first.days, first.schedule);
              else open([], null);
            }}
          >
            {t('hoursEditor.change')}
          </button>
        </div>
      )}
      {needsReview ? (
        <div id="hours-help" className={`banner warn ${frame.notice} ${frame.noticeWarn} ${frame.pointNoticeBanner}`}>
          <SellerIcon name="clock" size={20} /><p className="c" style={{ color: 'var(--ink)', flex: 1 }}>{t('pointDetails.hoursReview')}</p>
        </div>
      ) : (
        <p id="hours-help" className="c c2">{t('hoursEditor.help')}</p>
      )}
      <ul className={`card ${frame.hoursList} ${desktop.hoursListDesktop}`} aria-label={t('hoursEditor.summary')} data-testid="hours-summary">
        {groups.map((group) => (
          <li key={group.days.join(',')} className={`li ${frame.hoursRow} ${desktop.hoursRowDesktop}`}>
            <span className={`ts ${frame.hoursRowDays}`}>{daysLabel(group.days, dayName)}</span>
            <span className={`t ${frame.hoursRowVal}`} style={{ color: group.schedule.kind === 'unset' ? 'var(--ink3)' : undefined }}>{scheduleText(group.schedule, t)}</span>
            <button type="button" className={`btn btn-g sm ${frame.hoursRowBtn}`} disabled={disabled || edit !== null} onClick={() => open(group.days, group.schedule)}
              aria-label={t('hoursEditor.editGroup', { days: daysLabel(group.days, dayName) })}>{t('hoursEditor.change')}</button>
          </li>
        ))}
      </ul>
      {edit === null ? (
        <button type="button" className={`btn btn-o sm ${frame.hoursBtnSm}`} style={{ alignSelf: 'flex-start' }} onClick={() => open([], null)} disabled={disabled} data-testid="hours-other-days">
          <Ic name="plus" className="sm" />{t('hoursEditor.setDays')}
        </button>
      ) : (
        <div className={`card ${frame.confirmCard}`} role="group" aria-label={t('hoursEditor.editorLabel')} data-testid="hours-editor">
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className={`btn btn-o sm ${frame.hoursBtnSm}`} onClick={() => setEdit({ ...edit, days: [...WEEKDAYS] })} disabled={disabled}>{t('hoursEditor.everyDay')}</button>
            <button type="button" className={`btn btn-o sm ${frame.hoursBtnSm}`} onClick={() => setEdit({ ...edit, days: [...WEEKDAYS_ONLY] })} disabled={disabled}>{t('hoursEditor.weekdays')}</button>
            <button type="button" className={`btn btn-o sm ${frame.hoursBtnSm}`} onClick={() => setEdit({ ...edit, days: [] })} disabled={disabled}>{t('hoursEditor.chooseDays')}</button>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }} role="group" aria-label={t('hoursEditor.days')}>
            {WEEKDAYS.map((day) => (
              <button key={day} type="button" className={`chip${edit.days.includes(day) ? ' on' : ''}`} aria-pressed={edit.days.includes(day)}
                onClick={() => toggleDay(day)} disabled={disabled} style={{ minWidth: 44, minHeight: 44 }}>{dayName(day)}</button>
            ))}
          </div>
          <div className="fld">
            <label htmlFor="hours-kind">{t('hoursEditor.kind')}</label>
            <select id="hours-kind" className="inp" style={{ height: 44 }} value={edit.kind} disabled={disabled}
              onChange={(event) => setEdit({ ...edit, kind: event.target.value as EditorKind, intervals: edit.intervals.length > 0 ? edit.intervals : [{ open: '', close: '' }] })}>
              <option value="intervals">{t('hoursEditor.open')}</option>
              <option value="24h">{t('hours.aroundTheClock')}</option>
              <option value="closed">{t('hoursEditor.closed')}</option>
              <option value="unset">{t('hours.notSpecified')}</option>
            </select>
          </div>
          {edit.kind === 'intervals' && edit.intervals.map((interval, index) => (
            <div key={index} className={frame.hoursIntervals}>
              <input type="time" className={`inp num ${frame.hoursTimeInput}`} aria-label={t('hoursEditor.fromN', { n: index + 1 })} value={interval.open} disabled={disabled}
                onChange={(event) => setEdit({ ...edit, intervals: edit.intervals.map((item, i) => (i === index ? { ...item, open: event.target.value } : item)) })} />
              <span className="c2" aria-hidden="true">–</span>
              <input type="time" className={`inp num ${frame.hoursTimeInput}`} aria-label={t('hoursEditor.toN', { n: index + 1 })} value={interval.close} disabled={disabled}
                onChange={(event) => setEdit({ ...edit, intervals: edit.intervals.map((item, i) => (i === index ? { ...item, close: event.target.value } : item)) })} />
              {edit.intervals.length > 1 && (
                <button type="button" className="ib" style={{ width: 44, height: 44, flex: 'none' }} disabled={disabled} aria-label={t('hoursEditor.removeIntervalN', { n: index + 1 })}
                  onClick={() => setEdit({ ...edit, intervals: edit.intervals.filter((_, i) => i !== index) })}><Ic name="close" className="c2" /></button>
              )}
            </div>
          ))}
          {edit.kind === 'intervals' && edit.intervals.length < MAX_INTERVALS_PER_DAY && (
            <button type="button" className={`btn btn-g sm ${frame.inlineActionBtn}`} disabled={disabled}
              onClick={() => setEdit({ ...edit, intervals: [...edit.intervals, { open: '', close: '' }] })}>{t('hoursEditor.addBreak')}</button>
          )}
          <div role="status" className="c" style={{ display: 'flex', flexDirection: 'column', gap: 4 }} data-testid="hours-edit-summary">
            {edit.days.length === 0
              ? <span>{t('hoursEditor.pickDays')}</span>
              : candidate
                ? <span><b>{daysLabel(edit.days, dayName)}</b>: {scheduleText(candidate, t)}</span>
                : <span>{t(timesMissing ? 'hoursEditor.enterTimes' : 'hoursEditor.invalidTimes')}</span>}
            {takenOver.length > 0 && <span data-testid="hours-taken-over">{t('hoursEditor.replaces', { days: takenOver.map((day) => `${dayName(day)} (${scheduleText(value.days[day], t)})`).join(', ') })}</span>}
            {leftOut.length > 0 && <span data-testid="hours-left-out">{t('hoursEditor.keeps', { days: daysLabel(leftOut, dayName) })}</span>}
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className={`btn btn-o sm ${frame.hoursBtnSm}`} onClick={apply} disabled={disabled || edit.days.length === 0 || !candidate}>{t('hoursEditor.apply')}</button>
            <button type="button" className={`btn btn-g sm ${frame.hoursBtnSm}`} onClick={() => setEdit(null)} disabled={disabled}>{t('offerManage.cancel')}</button>
          </div>
        </div>
      )}
      <p className="vh" aria-live="polite">{announce}</p>
    </fieldset>
  );
}

// Card line: a contact with its state and, when not yet confirmed, the code step.
export function PointContactStatus({ label, contact, onVerified }: {
  label: string;
  contact: PointContactView;
  onVerified: () => void;
}) {
  const { t } = useSellerI18n();
  const [step, setStep] = useState<'idle' | 'sending' | 'code' | 'checking'>('idle');
  const [challenge, setChallenge] = useState<{ id: string; delivery?: OtpDeliveryReceipt } | null>(null);
  const [channels, setChannels] = useState<OtpChannelsCapabilities | null>(null);
  const [lastChannel, setLastChannel] = useState<OtpChannel | undefined>(undefined);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (contact.verified) return;
    let cancelled = false;
    fetch('/api/auth/otp/channels')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: OtpChannelsCapabilities | null) => {
        if (!cancelled && data && (data.primary === 'sms' || data.primary === 'telegram' || data.primary === 'test')) {
          setChannels({
            primary: data.primary,
            fallback: data.fallback === 'telegram' ? 'telegram' : null,
          });
        }
      })
      .catch(() => { /* Ignore capability lookup error; default channel still works. */ });
    return () => { cancelled = true; };
  }, [contact.verified]);

  async function request(channelOverride?: OtpChannel) {
    setError('');
    const previousStep = challenge ? 'code' : 'idle';
    const channelToSend = channelOverride ?? (challenge ? lastChannel : undefined);
    setStep('sending');
    try {
      const response = await fetch('/api/seller/points/contact-codes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(channelToSend ? { phone: contact.e164, channel: channelToSend } : { phone: contact.e164 }),
      });
      const data = await response.json().catch(() => ({})) as {
        challenge?: { id: string };
        delivery?: OtpDeliveryReceipt;
        error?: { code?: string };
      };
      if (!response.ok || !data.challenge) {
        const codeName = data.error?.code;
        if (codeName === 'OTP_REQUEST_THROTTLED') setError(t('error.OTP_REQUEST_THROTTLED'));
        else if (codeName === 'OTP_RATE_LIMITED') setError(t('error.OTP_RATE_LIMITED'));
        else if (codeName === 'OTP_SOURCE_THROTTLED') setError(t('error.OTP_SOURCE_THROTTLED'));
        else if (codeName === 'SMS_DAILY_CAP_REACHED' || codeName === 'SMS_TOTAL_CAP_REACHED') setError(t('error.SMS_DAILY_CAP_REACHED'));
        else setError(t('pointDetails.codeRequestError'));
        setStep(previousStep);
        return;
      }
      setLastChannel(channelToSend);
      setChallenge({ id: data.challenge.id, delivery: data.delivery });
      setStep('code');
    } catch {
      setError(t('pointDetails.codeRequestError'));
      setStep(previousStep);
    }
  }

  async function confirm() {
    if (!challenge) return;
    setError('');
    setStep('checking');
    try {
      const response = await fetch('/api/seller/points/contact-codes/confirm', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ challengeId: challenge.id, code: code.trim() }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({})) as { error?: { code?: string } };
        const errCode = data.error?.code;
        if (
          errCode === 'OTP_EXPIRED'
          || errCode === 'OTP_ATTEMPTS_EXHAUSTED'
          || errCode === 'OTP_NOT_ACTIVE'
          || errCode === 'INVALID_OTP_CHALLENGE'
        ) {
          setError(t(`error.${errCode}`));
        } else {
          setError(t('error.INVALID_OTP'));
        }
        setStep('code');
        return;
      }
      onVerified();
    } catch {
      setError(t('pointDetails.codeRequestError'));
      setStep('code');
    }
  }

  const channelIcon = label === 'WhatsApp'
    // eslint-disable-next-line @next/next/no-img-element -- mockup brand mark
    ? <img src={WHATSAPP_ICON} alt="" style={{ width: 24, height: 24, flex: 'none' }} />
    : <Ic name="phone" className="c2" />;
  return (
    <div className={`card ${frame.confirmCard}`}>
      <div className={frame.contactStatusHead}>
        {channelIcon}
        <div className={frame.sourceBody}>
          <div className={`ts ${frame.sourceTitle}`}>{label}: {formatPhone(contact.e164)}</div>
          <p className={frame.sourceHint}>{contact.verified ? t('pointDetails.visible') : t('pointDetails.notVerified')}</p>
        </div>
        {contact.verified
          ? <span className={`${frame.pointBadge} ${frame.detailBadgeOk}`}><Ic name="check" />{t('pointDetails.verified')}</span>
          : <span className={`${frame.pointBadge} ${frame.pointBadgeInfo}`}><Ic name="clock" />{t('pointDetails.waiting')}</span>}
      </div>
      {!contact.verified && (step === 'idle' || step === 'sending') && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <button type="button" className={`btn btn-o sm ${frame.hoursBtnSm}`} style={{ alignSelf: 'flex-start' }} onClick={() => void request()} disabled={step === 'sending'} aria-busy={step === 'sending'}>
            {step === 'sending' && <span className="spin" style={{ width: 14, height: 14, borderWidth: 2 }} />}{t('pointDetails.verify')}
          </button>
          {channels?.fallback === 'telegram' && (
            <button
              type="button"
              className={`btn btn-g sm ${frame.hoursBtnSm}`}
              data-testid="point-contact-telegram-fallback"
              onClick={() => void request('telegram')}
              disabled={step === 'sending'}
            >
              {t('auth.getCodeTelegram')}
            </button>
          )}
        </div>
      )}
      {!contact.verified && (step === 'code' || step === 'checking') && (
        // Not a <form>: this block sits inside the point form, and Enter must confirm the code, not save the point.
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <p className="t c2">{t('pointDetails.codeSent', { phone: contact.e164 })}</p>
          {challenge?.delivery?.mode === 'test' && <p className="c">{t('auth.testCode', { code: challenge.delivery.code })}</p>}
          {challenge?.delivery?.mode === 'sms' && challenge.delivery.status === 'sent' && (
            <div className="banner info" role="status" data-testid="point-contact-sms-sent" style={{ padding: 12, borderRadius: 12, display: 'flex', flexDirection: 'column', gap: 4, overflowWrap: 'anywhere' }}>
              <span className="c">{t('auth.smsSent')}</span>
            </div>
          )}
          {challenge?.delivery?.mode === 'telegram' && challenge.delivery.status === 'sent' && (
            <div className="banner info" role="status" data-testid="point-contact-telegram-sent" style={{ padding: 12, borderRadius: 12, display: 'flex', flexDirection: 'column', gap: 8, overflowWrap: 'anywhere' }}>
              <span className="c">{t('auth.tgSent', { bot: `@${challenge.delivery.botUsername}` })}</span>
              <a
                className="btn btn-o w"
                href={`https://t.me/${challenge.delivery.botUsername}`}
                target="_blank"
                rel="noopener noreferrer"
                style={{ minHeight: 44 }}
              >
                {t('auth.tgOpen')}
              </a>
            </div>
          )}
          {challenge?.delivery?.mode === 'telegram' && challenge.delivery.status === 'link_required' && (
            <div className="banner info" role="status" data-testid="point-contact-telegram-link" style={{ padding: 12, borderRadius: 12, display: 'flex', flexDirection: 'column', gap: 8, overflowWrap: 'anywhere' }}>
              <span className="c" style={{ lineHeight: 1.45 }}>{t('auth.tgSteps')}</span>
              <a
                className="btn btn-o lg w"
                href={challenge.delivery.botUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="point-contact-telegram-bot-link"
                style={{ minHeight: 48 }}
              >
                {t('auth.tgOpenBot')}
              </a>
            </div>
          )}
          <div className="fld">
            <label htmlFor={`code-${contact.e164}`}>{t('auth.otp')}</label>
            <input id={`code-${contact.e164}`} className={`inp num otp${error ? ' er' : ''}`} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(event) => setCode(event.target.value)} disabled={step === 'checking'} aria-invalid={error ? true : undefined}
              onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); if (code.trim().length === 6) void confirm(); } }} />
            {error && <ErrorLine>{error}</ErrorLine>}
          </div>
          <button type="button" className="btn btn-o lg w" onClick={() => void confirm()} disabled={step === 'checking' || code.trim().length !== 6} aria-busy={step === 'checking'}>
            {step === 'checking' && <span className="spin" />}{t('pointDetails.confirmCode')}
          </button>
          <button type="button" className="btn btn-g w" onClick={() => void request()} disabled={step === 'checking'}>{t('pointDetails.resend')}</button>
          {channels?.fallback === 'telegram' && challenge?.delivery?.mode !== 'telegram' && (
            <button
              type="button"
              className="btn btn-g w"
              data-testid="point-contact-resend-telegram"
              onClick={() => void request('telegram')}
              disabled={step === 'checking'}
            >
              {t('auth.getCodeTelegram')}
            </button>
          )}
        </div>
      )}
      {error && step === 'idle' && <div className="fld"><ErrorLine>{error}</ErrorLine></div>}
    </div>
  );
}
