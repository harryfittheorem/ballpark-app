'use client';

import { useState } from 'react';
import { fonts } from '@/lib/ownerBrandTokens';
import { formatMinor as formatMoney } from '@/lib/marketing/metrics';
import { SHOW_REACH_FREQUENCY } from '@/lib/marketing/series';
import type { AdCreativeSummary, MetricBlock } from '@/lib/marketing/types';
import './saved-ad-details.css';

type SavedAdDetailsProps = {
  creative: AdCreativeSummary;
  metrics: MetricBlock | null;
  currency: string | null;
  from: string;
  to: string;
  savedAt: string | null;
  importing: boolean;
  error: string | null;
};

function cleanValues(values: string[] | null | undefined): string[] {
  return Array.isArray(values) ? values.filter((value) => typeof value === 'string' && value.trim().length > 0) : [];
}

function safeDestination(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) return null;
    const sensitive = /token|auth|secret|signature|session|credential|api.?key|access.?key|^code$/i;
    if ([...parsed.searchParams.keys()].some((key) => sensitive.test(key))) return null;
    if (sensitive.test(decodeURIComponent(parsed.hash.slice(1)))) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function shortDate(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function formatCount(value: number | null): string {
  return value === null || !Number.isFinite(value)
    ? '—'
    : new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(value);
}

function formatRatio(value: number | null, percent = false): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return percent
    ? new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 2 }).format(value)
    : new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value);
}

function AssetImage({ src, alt, className = '' }: { src: string | null | undefined; alt: string; className?: string }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (!src || failedSrc === src) {
    return (
      <div className={`sad-media-placeholder ${className}`} role="img" aria-label={src ? `${alt} unavailable` : `${alt} not saved`}>
        <span aria-hidden="true" className="sad-placeholder-mark">▧</span>
        <span>{src ? 'Image unavailable' : 'No image saved'}</span>
      </div>
    );
  }
  return <img className={`sad-media-image ${className}`} src={src} alt={alt} onError={() => setFailedSrc(src)} loading="lazy" />;
}

function TextVariants({ title, values }: { title: string; values: string[] }) {
  if (!values.length) return null;
  return (
    <section className="sad-copy-group" aria-label={title}>
      <h3>{title}<span>{values.length}</span></h3>
      <ol className="sad-variant-list">
        {values.map((value, index) => (
          <li key={`${title}-${index}`} className="sad-variant">
            <span className="sad-variant-index">{String(index + 1).padStart(2, '0')}</span>
            <p>{value}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

function DestinationList({ urls }: { urls: string[] }) {
  if (!urls.length) return null;
  return (
    <section className="sad-copy-group" aria-label="Destinations">
      <h3>Destinations<span>{urls.length}</span></h3>
      <ul className="sad-link-list">
        {urls.map((url, index) => {
          const safeUrl = safeDestination(url);
          return (
            <li key={`destination-${index}`}>
              <span className="sad-link-index">{String(index + 1).padStart(2, '0')}</span>
              {safeUrl ? (
                <a href={safeUrl} target="_blank" rel="noopener noreferrer" title={safeUrl}>
                  <span>{safeUrl}</span><span aria-hidden="true" className="sad-external">↗</span>
                </a>
              ) : (
                <span className="sad-unsafe-url">Destination withheld — this saved URL is not a safe web link.</span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function metricValue(label: string, value: string) {
  return (
    <div className="sad-metric" key={label}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

export function SavedAdDetails({
  creative,
  metrics,
  currency,
  from,
  to,
  savedAt,
  importing,
  error,
}: SavedAdDetailsProps) {
  const details = creative.details;
  const primaryTexts = cleanValues(details?.primary_texts);
  const headlines = cleanValues(details?.headlines);
  const descriptions = cleanValues(details?.descriptions);
  const destinations = cleanValues(details?.destination_urls);
  const callsToAction = cleanValues(details?.call_to_actions);
  const images = [...new Set(cleanValues(details?.images))].filter(image => image !== creative.image_url);
  const carousel = details?.carousel ?? [];
  const videos = details?.videos ?? [];
  const format = creative.format ? creative.format[0].toUpperCase() + creative.format.slice(1) : 'Format unavailable';
  const isMissing = !details && !importing;

  return (
    <div className="saved-ad-details">
      <header className="sad-header">
        <div className="sad-title-block">
          <p className="sad-eyebrow">Saved creative</p>
          <h2 style={{ fontFamily: fonts.display }}>{creative.name || 'Unnamed ad'}</h2>
          <div className="sad-badges">
            <span className="sad-badge sad-badge-format">{format}</span>
            {creative.flexible && <span className="sad-badge">Flexible · {creative.variations} variations</span>}
            {creative.status && <span className="sad-badge sad-badge-status">{creative.status}</span>}
          </div>
        </div>
        <div className="sad-saved-at">
          <span>Saved</span>
          <time dateTime={savedAt || undefined}>{shortDate(savedAt)}</time>
        </div>
      </header>

      {error && <div className="sad-message sad-message-error" role="status">{error}</div>}
      {importing && (
        <div className="sad-message sad-message-importing" role="status">
          <span className="sad-import-dot" aria-hidden="true" />
          Creative details are still being imported. Showing saved information available so far.
        </div>
      )}
      {isMissing && (
        <div className="sad-message sad-message-missing">
          Full creative details were not saved for this ad. The available copy and image are shown below.
        </div>
      )}

      <section className="sad-performance" aria-labelledby="sad-performance-heading">
        <div className="sad-section-heading">
          <div>
            <p className="sad-eyebrow">Performance</p>
            <h3 id="sad-performance-heading">Selected dates</h3>
          </div>
          <span className="sad-date-range">{from} <span aria-hidden="true">→</span> {to}</span>
        </div>
        {metrics ? (
          <dl className="sad-metrics-grid">
            {metricValue('Spend', formatMoney(metrics.spend_minor, currency))}
            {metricValue('Impressions', formatCount(metrics.impressions))}
            {SHOW_REACH_FREQUENCY && metricValue('Reach', formatCount(metrics.reach))}
            {metricValue('Link clicks', formatCount(metrics.inline_link_clicks))}
            {metricValue('Leads', formatCount(metrics.leads))}
            {metricValue('Link CTR', formatRatio(metrics.link_ctr, true))}
            {metricValue('Cost / click', formatMoney(metrics.cpc_minor, currency))}
            {metricValue('Cost / lead', formatMoney(metrics.cpl_minor, currency))}
            {SHOW_REACH_FREQUENCY && metricValue('Frequency', formatRatio(metrics.frequency))}
          </dl>
        ) : (
          <div className="sad-empty-metrics">No performance metrics are available for these dates.</div>
        )}
      </section>

      <div className="sad-content-grid">
        <section className="sad-panel sad-creative-panel" aria-labelledby="sad-creative-heading">
          <div className="sad-section-heading">
            <div><p className="sad-eyebrow">Creative</p><h3 id="sad-creative-heading">Saved assets</h3></div>
          </div>

          <div className="sad-primary-asset">
            <AssetImage src={creative.image_url} alt={`${creative.name} primary creative`} />
            {creative.image_url && <span className="sad-asset-label">Primary asset</span>}
          </div>

          {images.length > 0 && (
            <div className="sad-image-strip" aria-label="Saved creative images">
              {images.map((image, index) => (
                <figure key={`image-${index}`}>
                  <AssetImage src={image} alt={`Saved creative image ${index + 1}`} />
                  <figcaption>Image {index + 1}</figcaption>
                </figure>
              ))}
            </div>
          )}

          {carousel.length > 0 && (
            <section className="sad-subsection">
              <h4>Carousel cards <span>{carousel.length}</span></h4>
              <div className="sad-carousel-list">
                {carousel.map((card, index) => {
                  const cardUrl = card.destination_url ? safeDestination(card.destination_url) : null;
                  return (
                    <article className="sad-carousel-card" key={`carousel-${index}`}>
                      <AssetImage src={card.image_url} alt={`Carousel card ${index + 1}`} />
                      <div className="sad-carousel-copy">
                        <span className="sad-card-index">CARD {String(index + 1).padStart(2, '0')}</span>
                        {card.headline && <h5>{card.headline}</h5>}
                        {card.description && <p>{card.description}</p>}
                        {card.call_to_action && <span className="sad-cta-chip">{card.call_to_action}</span>}
                        {card.destination_url && (
                          cardUrl
                            ? <a className="sad-card-link" href={cardUrl} target="_blank" rel="noopener noreferrer">Open destination <span aria-hidden="true">↗</span></a>
                            : <span className="sad-unsafe-url">Destination withheld — unsafe URL.</span>
                        )}
                        {card.video_id && (
                          <span className="sad-video-note">
                            Video ID: <code>{card.video_id}</code><br />
                            Playback available in Live Meta preview.
                          </span>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          {videos.length > 0 && (
            <section className="sad-subsection">
              <h4>Video creatives <span>{videos.length}</span></h4>
              <div className="sad-video-list">
                {videos.map((video, index) => (
                  <article className="sad-video-card" key={`${video.id}-${index}`}>
                    <div className="sad-video-poster">
                      <AssetImage src={video.thumbnail_url} alt={`Video ${video.id} poster`} />
                      <span className="sad-play-mark" aria-hidden="true">▶</span>
                    </div>
                    <div className="sad-video-info">
                      <span className="sad-card-index">VIDEO ID</span>
                      <code>{video.id}</code>
                      <p>Playback available in Live Meta preview.</p>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          )}
        </section>

        <section className="sad-panel sad-copy-panel" aria-labelledby="sad-copy-heading">
          <div className="sad-section-heading">
            <div><p className="sad-eyebrow">Message</p><h3 id="sad-copy-heading">Saved text</h3></div>
          </div>
          {primaryTexts.length > 0 ? (
            <TextVariants title="Primary text" values={primaryTexts} />
          ) : creative.copy?.trim() ? (
            <section className="sad-copy-group" aria-label="Primary text">
              <h3>Primary text</h3>
              <div className="sad-legacy-copy">{creative.copy}</div>
            </section>
          ) : (
            <div className="sad-inline-empty">No primary text saved.</div>
          )}
          <TextVariants title="Headlines" values={headlines} />
          <TextVariants title="Descriptions" values={descriptions} />

          {callsToAction.length > 0 && (
            <section className="sad-copy-group">
              <h3>Call to action<span>{callsToAction.length}</span></h3>
              <div className="sad-cta-list">{callsToAction.map((cta, index) => <span className="sad-cta-chip" key={`${cta}-${index}`}>{cta}</span>)}</div>
            </section>
          )}
          <DestinationList urls={destinations} />
          {creative.instagram_url && safeDestination(creative.instagram_url) && (
            <section className="sad-copy-group">
              <h3>Instagram post</h3>
              <a className="sad-ig-link" href={safeDestination(creative.instagram_url) || undefined} target="_blank" rel="noopener noreferrer">
                Open saved Instagram post <span aria-hidden="true">↗</span>
              </a>
            </section>
          )}
          {details && !primaryTexts.length && !headlines.length && !descriptions.length && !callsToAction.length && !destinations.length && !carousel.length && !videos.length && !images.length && !creative.copy && (
            <div className="sad-inline-empty">No text or media variants were saved for this creative.</div>
          )}
        </section>
      </div>
    </div>
  );
}

export default SavedAdDetails;
