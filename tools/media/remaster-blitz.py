#!/usr/bin/env python3
"""Ремастер готовых Shorts «Блиц-клуба»: новые титры и фон, исходные кадры и звук.
Не меняет исходник. Сценарий описывает границы частей в кадрах (30 fps).
Зависимости: Pillow, fonttools, ffmpeg/ffprobe, Node 22+ и pnpm install проекта.
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
import argparse
import json
import math
import re
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]
W,H,Z=360,640,3
C=155
PAL = dict(re.findall(r"(\w+):\s*'(#[0-9a-f]{6})'", (ROOT/'packages/assets/src/palette.ts').read_text(), re.I))
fonts = {}
glyphs={}
def glyph(c):
    if c not in glyphs:
        g=Image.new('L',(8,8)); ImageDraw.Draw(g).text((0,0),c,font=fonts['latin' if ord(c)<=127 else 'cyrillic'],fill=255)
        glyphs[c]=g.point(lambda v:255 if v>110 else 0)
    return glyphs[c]
def box(d,x,y,w,h,fill): 
    if w>0 and h>0:d.rectangle((x,y,x+w-1,y+h-1),fill=PAL.get(fill,fill))
def pixel_text(im,s,x,y,k=2,col='white',shadow=True):
    s=s.upper() if s not in 'abcdefgh' else s
    mask=Image.new('L',(len(s)*8,8)); 
    for i,c in enumerate(s):mask.paste(glyph(c),(8*i,0))
    mask=mask.resize((mask.width*k,mask.height*k),Image.Resampling.NEAREST)
    pos=(int(x-mask.width/2),int(y))
    if shadow: im.paste(PAL['ink'],(pos[0]+k,pos[1]+k),mask)
    im.paste(PAL[col],pos,mask)
def stepped(d,x,y,w,h,cut,col):
    p=[(x+cut,y),(x+w-cut-1,y),(x+w-cut-1,y+cut),(x+w-1,y+cut),(x+w-1,y+h-cut-1),(x+w-cut-1,y+h-cut-1),(x+w-cut-1,y+h-1),(x+cut,y+h-1),(x+cut,y+h-cut-1),(x,y+h-cut-1),(x,y+cut),(x+cut,y+cut)]
    d.polygon(p,fill=PAL[col])
def diamond(d,x,y,r,col):
    d.polygon([(x,y-r),(x+r,y),(x,y+r),(x-r,y)],fill=PAL[col])
def frame(d,x,y,w,h):
    stepped(d,x-3,y+3,w+6,h+5,4,'ink')
    stepped(d,x,y,w,h,3,'plum')
    stepped(d,x+2,y+2,w-4,h-4,2,'rust')
    stepped(d,x+4,y+4,w-8,h-8,2,'amber')
    stepped(d,x+6,y+6,w-12,h-12,2,'umber')
    stepped(d,x+7,y+7,w-14,h-14,1,'night')
    box(d,x+7,y+4,w-14,1,'yellow')
    box(d,x+6,y+h-6,w-12,1,'clay')
    for xx in (x+5,x+w-6):
        for yy in (y+5,y+h-6):
            diamond(d,xx,yy,4,'rust');diamond(d,xx,yy,3,'amber');diamond(d,xx,yy,1,'yellow')
ART = {}
def bigpiece(t,side):
    art=ART[t]; im=Image.new('RGBA',(34,40)); d=ImageDraw.Draw(im); top=39-len(art)
    if side=='w': lv=['fawn','tan','peach','sand','sand','white']; o='ink'; ring='umber'; eye='ink'
    else: lv=['ink','night','night','dusk','steel','slate']; o='ink';ring='ink';eye='yellow'
    def at(x,y):
        if not (0<=y<len(art) and 0<=x<34):return '.'
        return art[y][x] if x<len(art[y]) else '.'
    def put(x,y,col):
        if 0<=y+top<40:d.point((x,y+top),fill=PAL[col])
    for y in range(-1,len(art)+1):
        for x in range(34):
            ch=at(x,y)
            if ch=='.':
                if any(at(x+dx,y+dy)!='.' for dx,dy in [(1,0),(-1,0),(0,1),(0,-1)]):put(x,y,o)
                continue
            if ch=='x':put(x,y,ring);continue
            if ch=='e':put(x,y,eye);continue
            l=r=x
            while at(l-1,y)!='.': l-=1
            while at(r+1,y)!='.': r+=1
            n=((x+.5-l)/(r-l+1))*2-1
            shade=-.55*n+.83*math.sqrt(max(0,1-n*n))
            if at(x,y-1)=='.':shade+=.3
            if ch=='=':shade-=.5
            v=shade*4.4+([[0,2],[3,1]][y&1][x&1]/4-.375)*.9
            put(x,y,lv[max(0,min(5,math.floor(v)))])
    return im
def bg():
    im=Image.new('RGB',(W,H),PAL['ink']);d=ImageDraw.Draw(im)
    # Мягче игрового шахматного узора: производный тон палитры для читаемости титров.
    for y in range(0,H,16):
        for x in range(16 if y//16%2 else 0,W,32):box(d,x,y,16,16,'#1c1b2f')
    # Небольшой постоянный логотип использует шрифт и палитру игры.
    pixel_text(im,'БЛИЦ-КЛУБ',C,92,2,'amber')
    return im
def sparkle(d,x,y,r,col):
    box(d,x-1,y-r,3,r*2+1,col);box(d,x-r,y-1,r*2+1,3,col)
def badge(im,side,piece,cx,cy):
    d=ImageDraw.Draw(im);x=cx-29;y=cy-29
    # Медальон повторяет золотистую рамку доски.
    stepped(d,x-2,y+2,62,62,8,'ink')
    stepped(d,x,y,58,58,8,'plum')
    stepped(d,x+2,y+2,54,54,7,'rust')
    stepped(d,x+4,y+4,50,50,6,'amber')
    stepped(d,x+6,y+6,46,46,5,'ink')
    stepped(d,x+7,y+7,44,44,5,'slate' if side=='b' else 'dusk')
    sprite=bigpiece(piece,side)
    im.paste(sprite,(cx-17,cy-21),sprite)
def save(im,path): im.resize((W*Z,H*Z),Image.Resampling.NEAREST).save(path)
def title(path,speaker,side,piece,lines,colors):
    im=bg();d=ImageDraw.Draw(im)
    x,y,w,h=21,253,268,140
    frame(d,x,y,w,h)
    badge(im,side,piece,C,246)
    d=ImageDraw.Draw(im)
    speaker_color='cyan' if side=='b' else 'amber'
    # Небольшие акценты рядом с портретом.
    sparkle(d,C-43,245,3,speaker_color);sparkle(d,C+45,249,3,speaker_color)
    sparkle(d,C-53,255,1,'sand');sparkle(d,C+55,238,1,'sand')
    if speaker:
        pixel_text(im,speaker,C,280,2,speaker_color)
        slen=len(speaker)*16
        box(d,C-slen//2-45,287,30,1,'steel')
        box(d,C+slen//2+15,287,30,1,'steel')
    k=3 if max(map(len,lines))*8*3<=w-22 else 2
    # Контрастная иерархия текста с жёсткой пиксельной тенью.
    line_h=8*k+9
    start=338-(len(lines)*line_h-9)//2
    for i,(l,col) in enumerate(zip(lines,colors)):pixel_text(im,l,C,start+i*line_h,k,col)
    save(im,path)

def make_board(path, coordinates):
    im = bg()
    if coordinates:
        for i in range(8):
            pixel_text(im, str(8-i), 7, int(190+i*100/3), 1, 'sand')
            pixel_text(im, 'abcdefgh'[i], (113+i*100)/3, 460, 1, 'sand')
    save(im, path)


def load_assets(font_path, tmp):
    global ART
    pieces = ROOT/'apps/blitz-web/src/pieces.ts'
    js = f"import {{BIG_ART}} from {json.dumps(pieces.as_uri())}; console.log(JSON.stringify(BIG_ART))"
    ART = json.loads(subprocess.check_output(['node', '--experimental-strip-types', '--input-type=module', '-e', js]))
    if font_path:
        fonts['latin'] = fonts['cyrillic'] = ImageFont.truetype(str(font_path), 8)
    else:
        # Используем тот же Press Start 2P, что уже ставит клиент; не скачиваем ничего.
        from fontTools.ttLib import TTFont
        font_dir = ROOT/'apps/blitz-web/node_modules/@fontsource/press-start-2p/files'
        for subset in ('latin', 'cyrillic'):
            source = font_dir/f'press-start-2p-{subset}-400-normal.woff'
            output = tmp/f'{subset}.ttf'
            with TTFont(source) as f:
                f.flavor = None
                f.save(output)
            fonts[subset] = ImageFont.truetype(str(output), 8)


def validate(parts, frames):
    cursor = 0
    if not isinstance(parts, list) or not parts:
        raise ValueError('Нужен непустой список parts')
    for p in parts:
        start, end = p.get('from'), p.get('to')
        if type(start) is not int or type(end) is not int or start != cursor or end <= start:
            raise ValueError('Части должны последовательно покрывать исходник кадр в кадр, без дыр и наложений')
        cursor = end
        if p.get('kind') == 'dialogue':
            lines = p.get('lines')
            if not isinstance(lines, list) or not 1 <= len(lines) <= 2 or any(not isinstance(s, str) or not s or len(s.upper()) > 15 for s in lines):
                raise ValueError('Реплика: одна-две строки, до 15 знаков в строке')
            if p.get('side') not in ('w', 'b') or p.get('piece', 'k') not in ('p', 'n', 'b', 'r', 'q', 'k'):
                raise ValueError('Нужны сторона w/b и шахматная фигура p/n/b/r/q/k')
            speaker = p.get('speaker', '')
            if not isinstance(speaker, str) or len(speaker) > 8:
                raise ValueError('Имя говорящего — до 8 знаков')
            colors = p.get('colors', ['white'] * (len(lines)-1) + ['yellow' if len(lines)>1 else 'white'])
            if len(colors) != len(lines) or any(c not in ('white','yellow','amber','cyan') for c in colors):
                raise ValueError('У каждой строки — цвет white/yellow/amber/cyan')
        elif p.get('kind') != 'board':
            raise ValueError('kind: dialogue или board')
    if cursor != frames:
        raise ValueError(f'Сценарий покрывает {cursor} кадров, в исходнике {frames}')


def probe(path):
    info = json.loads(subprocess.check_output(['ffprobe','-v','error','-count_frames','-show_entries','stream=codec_type,width,height,r_frame_rate,nb_read_frames','-of','json',str(path)]))
    video = next(s for s in info['streams'] if s['codec_type']=='video')
    if (video['width'],video['height'],video['r_frame_rate']) != (1080,1920,'30/1'):
        raise ValueError('Ожидается исходник 1080×1920, CFR 30 fps')
    if not any(s['codec_type']=='audio' for s in info['streams']):
        raise ValueError('Исходник не содержит звуковой дорожки')
    return int(video['nb_read_frames'])


def render(parts, src, out, font_path):
    frames = probe(src)
    validate(parts, frames)
    if src.resolve()==out.resolve():
        raise ValueError('Нельзя перезаписывать исходник')
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='blitz-dialogue-') as name:
        tmp=Path(name)
        load_assets(font_path, tmp)
        def run(args):
            subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y',*map(str,args)], check=True)
        paths=[]
        for i,p in enumerate(parts):
            pic=tmp/f'{i}.png'
            board=p['kind']=='board'
            if board:
                make_board(pic,p.get('coordinates',True))
            else:
                lines=p['lines']
                colors=p.get('colors',['white']*(len(lines)-1)+['yellow' if len(lines)>1 else 'white'])
                title(pic,p.get('speaker',''),p['side'],p.get('piece','k'),lines,colors)
            part=tmp/f'part{i}.mp4'
            paths.append(part)
            args=['-loop','1','-framerate',30,'-i',pic]
            if board:
                # Только фон меняется. Оригинальные кадры доски, приближения и ходы остаются неизменными.
                args+=['-ss',f"{p['from']/30:.9f}",'-i',src,'-filter_complex','[1:v]crop=850:852:90:502[c];[0:v][c]overlay=40:506:shortest=1[v]','-map','[v]']
            else:
                args+=['-map','0:v']
            run(args+['-frames:v',p['to']-p['from'],'-an','-c:v','libx264','-preset','veryfast','-crf','17','-pix_fmt','yuv420p','-r',30,part])
        # Без потери кадров и без перекодирования исходной дорожки (даже при монтаже диалогов).
        lst=tmp/'concat.txt'
        lst.write_text(''.join(f"file 'part{i}.mp4'\n" for i in range(len(paths))))
        visual=tmp/'visual.mp4'
        run(['-f','concat','-safe','1','-i',lst,'-c','copy',visual])
        final=tmp/'final.mp4'
        run(['-i',visual,'-i',src,'-map','0:v','-map','1:a:0','-c','copy','-movflags','+faststart',final])
        if probe(final)!=frames:
            raise RuntimeError('Число кадров результата не совпало с исходником')
        # Проверяем декодирование до выдачи; копируем в нужную папку только готовый файл.
        run(['-i',final,'-f','null','-'])
        import shutil
        shutil.copyfile(final,out)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('scenario',type=Path)
    parser.add_argument('--input',required=True,type=Path)
    parser.add_argument('--out',required=True,type=Path)
    parser.add_argument('--font',type=Path,help='Локальный TTF Press Start 2P с кириллицей (необязательно)')
    opts=parser.parse_args()
    render(json.loads(opts.scenario.read_text())['parts'], opts.input, opts.out, opts.font)
    print(opts.out)

if __name__=='__main__':
    main()
