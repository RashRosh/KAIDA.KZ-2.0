import Link from 'next/link';
import type { LegalDocument } from '@/modules/legal/legal-documents';
import type { SupportTelegram } from '@/modules/legal/support-telegram';
import type { SupportWhatsapp } from '@/modules/legal/support-whatsapp';
import offerStyles from '../_ui/offer.module.css';
import { LegalBackButton } from './LegalBackButton';
import styles from './legal-page.module.css';

export function formatLegalEffectiveDate(
  doc: Pick<LegalDocument, 'locale' | 'effectiveLabel' | 'effectiveDate'>,
): string {
  if (doc.locale === 'kk') {
    return `${doc.effectiveDate} ж. редакция`;
  }
  const cleanLabel = doc.effectiveLabel.replace(/:+$/, '').trim();
  return `${cleanLabel} ${doc.effectiveDate}`;
}

export function LegalDocumentPage({
  document: doc,
  supportTelegram,
  supportWhatsapp = null,
}: {
  document: LegalDocument;
  supportTelegram: SupportTelegram | null;
  supportWhatsapp?: SupportWhatsapp | null;
}) {
  const tocTitle = doc.locale === 'kk' ? 'Мазмұны' : 'Содержание';
  const tocHeadingId = `legal-toc-${doc.kind}`;

  return (
    <div className={`${offerStyles.screen} ${styles.legalScreen}`}>
      <div className="kaida kaida-app motion">
        <div className="ph">
          <header className={`${offerStyles.tokens} ${offerStyles.top} ${styles.top}`}>
            <LegalBackButton label={doc.backLabel} />
            <h1 className={styles.title}>{doc.title}</h1>
          </header>
          <main className={`body np ${offerStyles.body} ${offerStyles.tokens} ${styles.legalBody}`}>
            <div className={styles.content}>
              <p className={styles.meta} data-testid="legal-effective-date">
                {formatLegalEffectiveDate(doc)}
              </p>
              <div className={styles.layout}>
                <aside className={styles.toc} aria-labelledby={tocHeadingId} data-testid="legal-toc">
                  <h2 id={tocHeadingId} className={styles.tocTitle}>
                    {tocTitle}
                  </h2>
                  <ol className={styles.tocList}>
                    {doc.sections.map((section) => (
                      <li key={section.id}>
                        <a
                          href={`#legal-${doc.kind}-${section.id}`}
                          className={styles.tocLink}
                        >
                          {section.heading}
                        </a>
                      </li>
                    ))}
                  </ol>
                </aside>
                <div className={styles.articleColumn}>
                  <article className={styles.sheet} data-testid={`legal-doc-${doc.kind}`}>
                    {doc.sections.map((section) => (
                      <section key={section.id} aria-labelledby={`legal-${doc.kind}-${section.id}`}>
                        <h2 id={`legal-${doc.kind}-${section.id}`} className={styles.sectionHeading}>
                          {section.heading}
                        </h2>
                        {section.paragraphs?.map((paragraph, index) => (
                          <p key={index}>{paragraph}</p>
                        ))}
                        {section.bullets && (
                          <ul className={styles.list}>
                            {section.bullets.map((bullet, index) => (
                              <li key={index}>
                                {bullet.lead && <strong className={styles.lead}>{bullet.lead} </strong>}
                                {bullet.text}
                              </li>
                            ))}
                          </ul>
                        )}
                        {section.after && <p>{section.after}</p>}
                        {section.isContacts && (
                          <div className={styles.contacts} data-testid="legal-contacts">
                            <p className={styles.contactsLead}>{doc.contactsLead}</p>
                            <ul className={styles.contactList}>
                              <li>
                                <span>{doc.emailLabel}:</span>
                                <a
                                  href={`mailto:${doc.contactEmail}`}
                                  className={styles.inlineLink}
                                  data-testid="legal-contact-email"
                                >
                                  {doc.contactEmail}
                                </a>
                              </li>
                              {supportTelegram && (
                                <li>
                                  <span>{doc.telegramLabel}:</span>
                                  <a
                                    href={supportTelegram.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className={styles.inlineLink}
                                    data-testid="legal-contact-telegram"
                                  >
                                    {supportTelegram.handle}
                                  </a>
                                </li>
                              )}
                              {supportWhatsapp && (
                                <li>
                                  <span>{doc.whatsappLabel}:</span>
                                  <a
                                    href={supportWhatsapp.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className={styles.inlineLink}
                                    data-testid="legal-contact-whatsapp"
                                  >
                                    {supportWhatsapp.displayPhone}
                                  </a>
                                </li>
                              )}
                            </ul>
                          </div>
                        )}
                      </section>
                    ))}
                  </article>
                  <div className={styles.crossCard}>
                    <p className={styles.crossPrompt}>{doc.crossLink.prompt}</p>
                    <Link
                      href={doc.crossLink.href}
                      className={styles.inlineLink}
                      data-testid="legal-cross-link"
                    >
                      {doc.crossLink.label}
                    </Link>
                  </div>
                </div>
              </div>
            </div>
          </main>
        </div>
      </div>
    </div>
  );
}
