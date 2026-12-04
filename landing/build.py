"""Build keeps.html: keeps.src.html with its fonts inlined, so the landing is one self-contained file.

Run from anywhere:  python3 landing/build.py
"""
import base64
import pathlib

here = pathlib.Path(__file__).parent
src = (here / 'keeps.src.html').read_text()




def woff2(family: str, file: str, weight: str) -> str:
    data = base64.b64encode((here / 'fonts' / file).read_bytes()).decode()
    return "@font-face{font-family:\"%s\";font-weight:%s;font-display:swap;src:url(data:font/woff2;base64,%s) format('woff2')}" % (family, weight, data)


fonts = '\n'.join([
    # Shore: Geist and Geist Mono (SIL OFL, Vercel).
    woff2('Geist', 'Geist-Variable.woff2', '100 900'),
    woff2('Geist Mono', 'GeistMono-Variable.woff2', '100 900'),
])
out = src.replace('/*FONTS*/', fonts, 1)
(here / 'keeps.html').write_text(out)
# The app shows the same page as its first screen (as /landing.html?embed).
public = here.parent / 'ui' / 'public'
public.mkdir(exist_ok=True)
(public / 'landing.html').write_text(out)
print(f'keeps.html written ({len(out) // 1024} KB)')
