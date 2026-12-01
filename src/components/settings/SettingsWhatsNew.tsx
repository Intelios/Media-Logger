import { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { ChevronRight } from 'lucide-react';
import changelogData from '../../data/changelog.json';
import { cn } from '../../lib/utils_ui';

type ChangelogRelease = {
    version: string;
    title: string;
    date: string;
    body: string;
    prerelease: boolean;
    url?: string;
};

type ChangelogData = {
    generatedAt: string | null;
    source: string;
    repository: string | null;
    releases: ChangelogRelease[];
};

const changelog = changelogData as ChangelogData;
const markdownPlugins = [remarkGfm];
const FIRST_PAGE = 8;

function formatReleaseDate(value: string): string {
    const [year, month, day] = value.split('-').map(Number);
    if (!year || !month || !day) return value || 'Unknown date';
    return new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
        .format(new Date(year, month - 1, day));
}

/** First line of real content, without Markdown list or heading marks. */
function previewLine(body: string): string {
    for (const raw of body.split('\n')) {
        const line = raw.replace(/^\s*(?:[-*+]|\d+\.|#+)\s*/, '').replace(/[*_`]/g, '').trim();
        if (line && !line.endsWith(':')) return line;
    }
    return 'No release notes.';
}

export default function SettingsWhatsNew() {
    const [expanded, setExpanded] = useState<string | null>(() => changelog.releases[0]?.version ?? null);
    const [showAll, setShowAll] = useState(false);
    const releases = showAll ? changelog.releases : changelog.releases.slice(0, FIRST_PAGE);

    return (
        <section className="st-card st-news">
            <div className="st-card-head">
                <h3 className="st-card-title">What’s new</h3>
                <span className="st-fine">Bundled, so it works offline</span>
            </div>
            {changelog.releases.length === 0 ? (
                <div className="st-empty">No release notes are bundled with this build.</div>
            ) : (
                <ol className="st-releases">
                    {releases.map((release) => {
                        const open = expanded === release.version;
                        return (
                            <li key={release.version} className={cn('st-release', open && 'is-open')}>
                                <button
                                    type="button"
                                    className="st-release-head"
                                    aria-expanded={open}
                                    onClick={() => setExpanded(open ? null : release.version)}
                                >
                                    <span className="st-release-version">{release.version}</span>
                                    {release.prerelease && <span className="st-chip is-small">Prerelease</span>}
                                    <span className="st-release-date">{formatReleaseDate(release.date)}</span>
                                    <ChevronRight size={15} className="st-release-chevron" aria-hidden />
                                </button>
                                {open ? (
                                    <div className="changelog-markdown st-release-body">
                                        {release.body
                                            ? <ReactMarkdown remarkPlugins={markdownPlugins}>{release.body}</ReactMarkdown>
                                            : <p>No release notes were provided for this release.</p>}
                                    </div>
                                ) : (
                                    <p className="st-release-preview">{previewLine(release.body)}</p>
                                )}
                            </li>
                        );
                    })}
                </ol>
            )}
            {!showAll && changelog.releases.length > FIRST_PAGE && (
                <button type="button" className="st-btn is-quiet st-full" onClick={() => setShowAll(true)}>
                    Show every release
                </button>
            )}
        </section>
    );
}
