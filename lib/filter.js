/* Removes the departments a user may not see from the Production dashboard page.
   The data is removed on the server, so it never reaches the browser.
   If the page layout changes and a data block cannot be found, nothing is sent. */
const UNITS = {
  PSC: { block: 'dashboard-data', keys: ['assembly', 'winding', 'shell'] },
  BLDC: { block: 'bldc-data', keys: ['assembly', 'winding', 'molding'] },
};

function emptyData(html, { block, keys }) {
  const open = `<script id="${block}" type="application/json">`;
  const parts = html.split(open);
  if (parts.length !== 2) throw new Error('Data block not found: ' + block);
  const end = parts[1].indexOf('</script>');
  if (end < 0) throw new Error('Data block not closed: ' + block);
  const { meta } = JSON.parse(parts[1].slice(0, end));
  const empty = Object.fromEntries(keys.flatMap((k) => [[k, []], [k + 'Rejection', []]]));
  if (meta) empty.meta = meta;
  return parts[0] + open + JSON.stringify(empty).replace(/<\//g, '<\\/') + parts[1].slice(end);
}

export function filterDashboard(html, allowed, userId) {
  const on = Object.keys(UNITS).filter((u) => allowed.includes(u));
  if (!on.length) throw new Error('No department allowed');
  for (const off of Object.keys(UNITS).filter((u) => !on.includes(u))) {
    html = emptyData(html, UNITS[off]);
    /* screen only: hide the department in the sidebar and open on the allowed one */
    html = html.replace(new RegExp(`^[ \\t]*${off}:\\{icon:.*\\r?\\n`, 'm'), '')
      .replaceAll(`setUnitData('${off}')`, `setUnitData('${on[0]}')`)
      .replaceAll(`unit:'${off}'`, `unit:'${on[0]}'`)
      .replaceAll(`unit: '${off}'`, `unit: '${on[0]}'`)
      .replaceAll(`.sb-group[data-unit="${off}"]`, `.sb-group[data-unit="${on[0]}"]`);
  }
  /* the assistant expects both departments to exist, even when one has no rows */
  html = html.replace('const DEPTS_BY_UNIT={};', 'const DEPTS_BY_UNIT={PSC:[],BLDC:[]};');
  /* keep each user's chat history separate on a shared computer */
  return html.replace("const CHAT_KEY='pbChat1';", () => `const CHAT_KEY=${JSON.stringify('pbChat1_' + userId).replace(/</g, '')};`);
}
