#!/usr/bin/env python3
"""Bundle the app into one self-contained .html file.

    python3 build-single-file.py                       # -> Variation Cover Sheet.html
    python3 build-single-file.py --out somewhere.html

Everything is inlined — stylesheet, the html2pdf bundle, the logo and every
script — so the result is a single file that runs with no server, no install
and no network. Double-click it and the app opens.

That matters more here than it looks: the letterhead logo has to be drawn into
the PDF by html2canvas, and a logo fetched from a neighbouring file taints the
canvas when the page is opened from disk, which silently blanks it. Inlined, it
always renders.

THIS COPY HAS NO DATA AND NO FLOWS. Projects, the variation log and the Power
Automate flows are reached only through the site's Netlify functions, which
check the person's Microsoft sign-in. Opened from the disk there is no server,
so this copy can draw and download a cover sheet from what is typed into it,
and nothing else. It never contains a flow URL or a database key.
"""
import argparse
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DEFAULT_OUT = ROOT / 'Variation Cover Sheet.html'


def read(rel):
    path = ROOT / rel
    if not path.exists():
        sys.exit('missing: %s' % rel)
    return path.read_text(encoding='utf-8')


def guard(text, rel):
    """A literal </script> inside inlined JS would close the tag early and the
    rest of the app would render as text. Nothing does this today; check anyway,
    because the failure is silent and total."""
    if re.search(r'</\s*script', text, re.I):
        sys.exit('%s contains a literal </script> — escape it before inlining' % rel)
    return text


def build_info():
    """A stamp anyone can read, naming nothing secret: when this copy was built.
    Enough to tell a stale deploy from a fresh one.

    It used to say which flow URLs the build carried. Builds carry none now:
    the URLs live only in the site's environment variables, read at runtime by
    netlify/functions/flow.js, and no build may write one into a page."""
    import datetime, json
    stamp = datetime.datetime.now().astimezone().strftime('%Y-%m-%d %H:%M %Z')
    return ('/* Generated at build time — see assets/build-info.js. */\n'
            'const BUILD_INFO = {\n'
            '  builtAt: %s\n'
            '};\n') % json.dumps(stamp)


def app_scripts():
    """The app's scripts, in order, from APP_SCRIPTS in boot.js -- the one
    list of them, so this build cannot fall behind the deployed site."""
    source = read('boot.js')
    m = re.search(r'const APP_SCRIPTS = \[(.*?)\];', source, re.S)
    if not m:
        sys.exit('boot.js has no APP_SCRIPTS list — the builder is out of date')
    body = re.sub(r'//[^\n]*', '', m.group(1))
    scripts = re.findall(r"'([^']+)'", body)
    if not scripts:
        sys.exit('APP_SCRIPTS in boot.js is empty')
    return scripts


GATE_SCRIPTS = ('<script src="msal-browser.min.js"></script>\n'
                '<script src="app-config.js"></script>\n'
                '<script src="auth.js"></script>\n'
                '<script src="boot.js"></script>')


def strip_sign_in(html):
    """index.html without the sign-in gate, with the app's script tags back
    where the gate's were (to be inlined next)."""
    if GATE_SCRIPTS not in html:
        sys.exit('index.html no longer ends with the sign-in scripts — the builder is out of date')
    html = html.replace(GATE_SCRIPTS, '\n'.join('<script src="%s"></script>' % rel for rel in app_scripts()))
    # the offline copy is opened from the disk, so it is not an installable app
    html = html.replace('<script src="pwa.js"></script>\n', '', 1)
    html = html.replace('<link rel="manifest" href="manifest.webmanifest">\n', '', 1)
    html = html.replace('<body class="auth-pending">', '<body>', 1)
    html = html.replace('<link rel="stylesheet" href="auth-gate.css">\n', '', 1)
    html = re.sub(r'<div id="authGate">.*?</div>\n?', '', html, count=1, flags=re.S)
    for left in ('auth-pending', 'auth-gate.css', 'id="authGate"', 'src="boot.js"'):
        if left in html:
            sys.exit('index.html still has %s after taking the sign-in out' % left)
    return html


def build():
    html = read('index.html')

    css = read('assets/styles.css')
    html = html.replace(
        '<link rel="stylesheet" href="assets/styles.css">',
        '<style>\n' + css + '\n</style>')

    # The deployed index.html loads only the sign-in gate; boot.js loads the
    # app's scripts once the session is confirmed. This copy runs from the disk,
    # where the gate never applies, so the gate comes out and the app's scripts
    # go in where it was, in boot.js's order.
    html = strip_sign_in(html)
    for rel in app_scripts():
        tag = '<script src="%s"></script>' % rel
        source = build_info() if rel == 'assets/build-info.js' else read(rel)
        html = html.replace(tag, '<script>\n' + guard(source, rel) + '\n</script>')

    if 'src="assets/' in html or 'src="vendor/' in html or 'href="assets/' in html:
        sys.exit('something still points at a separate file; not shipping a broken bundle')
    leak = re.search(r'sig=[A-Za-z0-9_-]{10,}|sb_(?:secret|publishable)_[A-Za-z0-9_-]{10,}', html)
    if leak:
        sys.exit('the bundle contains what looks like a credential (%s...) — not writing it' % leak.group(0)[:12])
    return html


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--out', default=str(DEFAULT_OUT), help='where to write the bundle')
    args = ap.parse_args()

    html = build()
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(html, encoding='utf-8')
    print('%s  (%.1f MB)' % (out.name, len(html.encode('utf-8')) / 1048576))


if __name__ == '__main__':
    main()
