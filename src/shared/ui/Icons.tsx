import { useEffect, useState } from 'react';
import groupsIconSvg from '../assets/omnibox-icons/groups-icon.svg?raw';
import { letterOf } from '../lib/url.ts';

const PROFILE_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="3.5"/><path d="M5 19v-1a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v1"/></svg>';
const PRIVATE_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M4 13h16M6.5 13l1.5-6 4 1 4-1 1.5 6m-7 3h3"/><circle cx="8" cy="16.5" r="2.5"/><circle cx="16" cy="16.5" r="2.5"/></svg>';
const MUTED_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5L6 9H3v6h3l5 4V5z"/><path d="M22 9l-6 6"/><path d="M16 9l6 6"/></svg>';
const SPEAKER_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5L6 9H3v6h3l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.8 5.8a9 9 0 0 1 0 12.4"/></svg>';
const MEDIA_NOTE_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V6l11-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/></svg>';

function injectSvgClass(raw: string, cls: string): string {
  return raw.replace('<svg', `<svg aria-hidden="true" focusable="false" class="${cls}"`);
}

export function InlineSvg({ raw, className }: { raw: string; className: string }) {
  return <span style={{ display: 'contents' }} dangerouslySetInnerHTML={{ __html: injectSvgClass(raw, className) }} />;
}

export function GroupsIcon() {
  return (
    <span className="pill-icon groups-svg-wrap" aria-hidden="true">
      <InlineSvg raw={groupsIconSvg} className="addr-svg" />
    </span>
  );
}

export function ProfileIcon({ isPrivate }: { isPrivate: boolean }) {
  return (
    <span className="pill-icon profile-svg-wrap" aria-hidden="true">
      <InlineSvg raw={isPrivate ? PRIVATE_SVG : PROFILE_SVG} className="addr-svg profile-svg" />
    </span>
  );
}

export function MutedIcon() {
  return <InlineSvg raw={MUTED_SVG} className="addr-svg tab-mute-svg" />;
}

export function SpeakerIcon() {
  return <InlineSvg raw={SPEAKER_SVG} className="addr-svg tab-mute-svg" />;
}

export function MediaNoteIcon() {
  return <InlineSvg raw={MEDIA_NOTE_SVG} className="addr-svg" />;
}

export function Favicon({ url, iconUrl }: { url: string; iconUrl: string | null }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [iconUrl]);

  if (!iconUrl || failed) {
    return <span className="favicon letter">{letterOf(url)}</span>;
  }

  return (
    <span className="favicon-wrap">
      <img className="favicon" src={iconUrl} alt="" onError={() => setFailed(true)} />
    </span>
  );
}

export function BrandMark() {
  return (
    <span className="brand-svg">
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="59.4 110.6 467.1 442.8" width="18" height="18" aria-hidden="true">
        <path
          fill="#6214C4"
          d="M61.0774 202.708C62.0334 201.199 62.8444 200.084 64.5014 199.099C98.3675 178.976 132.449 159.222 166.5 139.414C181.583 130.64 196.827 122.095 211.842 113.214C214.845 111.438 217.598 110.557 220.788 112.396C225.207 114.944 229.525 117.619 233.987 120.113C254.876 131.789 275.654 143.731 296.719 155.08C298.111 155.83 299.258 156.936 300.259 158.16C301.063 159.94 301.796 161.795 301.808 163.748C301.917 182.264 301.714 200.738 302.203 219.25C302.438 228.162 302.221 237.088 302.297 246.003C302.309 247.351 302.44 248.116 303.321 249.032C307.288 246.119 311.571 243.671 315.803 241.159L367.201 211.361C387.739 199.673 407.963 187.41 428.518 175.755C432.601 173.439 436.829 173.301 441 175.458L520.956 216.643C525.561 222.095 526.091 223.547 526.117 226.75L526.155 462.25C526.1 469.044 526.252 472.335 520.505 475.906L422.249 536.998C416.523 540.412 410.328 539.474 405.252 535.244C402.409 532.875 402.192 528.93 402.167 525.5L402.081 402.693L305.498 462.039C299.875 465.374 298.061 465.215 293.62 461.577L191.082 410.836L191.072 522.75C190.977 528.002 190.079 530.5 185.811 533.202L161.78 548.083C153.009 553.321 149.557 549.96 140.872 545.181L65.7344 503.537C60.7973 500.785 59.7224 497.653 59.6675 491.75L59.7062 208.5C59.732 206.499 60.3649 204.578 61.0774 202.708Z"
        />
        <path
          fill="#6161F8"
          d="M303.321 249.032L428.518 175.755C432.601 173.439 436.829 173.301 441 175.458L520.956 216.643C525.561 222.095 526.091 223.547 526.117 226.75L526.155 462.25C526.1 469.044 526.252 472.335 520.505 475.906L422.249 536.998C416.523 540.412 410.328 539.474 405.252 535.244C402.409 532.875 402.192 528.93 402.167 525.5L402.081 402.693L305.498 462.039C299.875 465.374 298.061 465.215 293.62 461.577L293.223 370.283L401.738 295.364L303.321 249.032Z"
        />
        <path
          fill="#7E7FFD"
          d="M303.321 249.032L428.518 175.755C432.601 173.439 436.829 173.301 441 175.458L524.347 219.494L401.738 295.364L303.321 249.032Z"
        />
        <path
          fill="#FE6665"
          d="M61.0774 202.708L211.842 113.214C214.845 111.438 217.598 110.557 220.788 112.396L300.259 158.16L303.321 249.032L401.738 295.364L293.223 370.283L173.499 310.032C167.813 307.159 166.48 304.833 166.23 298.224L164.912 265.749L61.0774 202.708Z"
        />
      </svg>
    </span>
  );
}
