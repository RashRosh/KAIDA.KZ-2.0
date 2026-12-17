export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { translateBacklogOnStartup } = await import('./modules/offers/translation/seller-comment-translation.runtime');
  // Not awaited: the server must become ready without waiting for the translator.
  void translateBacklogOnStartup();
  // actuality-reminders: the reminder job every 15 minutes (only when push keys are set).
  const { startReminderScheduler } = await import('./modules/reminders/application/reminder-scheduler');
  startReminderScheduler();
  // perf-photos: keeps the public photo copies in step with the database (only when PUBLIC_PHOTO_DIR is set).
  const { startPublicPhotoSync } = await import('./modules/media/application/public-photo-sync.runtime');
  startPublicPhotoSync();
}
