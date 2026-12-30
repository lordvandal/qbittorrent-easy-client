/**
 * What an article's title says about the series or the album, without the
 * episode, the quality and the group: "My.Show.S01E02.1080p.WEB-GRP" becomes
 * "My Show". A rule matches every torrent whose name has these words.
 */
export default function ruleWords(title: string): string {
  const plain = title
    .replace(/^\s*\[[^\]]*\]\s*/, '')
    .replace(/[._]+/g, ' ')
    .trim();
  const end = plain.search(
    /\s+-?\s*(?:s\d{1,2}(?:e\d{1,3})?\b|\d{1,2}x\d{2,3}\b|e\d{2,3}\b|-\s*\d{2,4}\b|\(?(?:19|20)\d{2}\)?\b|\d{3,4}[pi]\b|\[|\()/i
  );
  // Nothing to cut off: the title is the name, dots and all
  return (
    (end > 0 &&
      plain
        .slice(0, end)
        .replace(/[\s-]+$/, '')
        .trim()) ||
    title.trim()
  );
}
