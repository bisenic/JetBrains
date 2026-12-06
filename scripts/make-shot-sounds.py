"""Builds the shot sounds from clips already in assets/sounds (needs ffmpeg, numpy, scipy):
boomerang_whirr_loop, boomerang_turn, snake_hiss_long, snake_hiss_loop, bug_hit, tornado_swell, tornado_swell_long.
Run from the repo root: python scripts/make-shot-sounds.py"""
import subprocess, numpy as np, sys, os
SR=44100
D=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','assets','sounds')+os.sep
def load(name, filt=None):
    cmd=['ffmpeg','-v','error','-i',D+name+'.ogg']+(['-af',filt] if filt else [])+['-ac','1','-ar',str(SR),'-f','f32le','-']
    return np.frombuffer(subprocess.run(cmd,capture_output=True,check=True).stdout,dtype=np.float32).copy()
def save(name,x,peak=0.89):
    x=x/ (np.max(np.abs(x))+1e-9)*peak
    p=subprocess.run(['ffmpeg','-v','error','-y','-f','f32le','-ar',str(SR),'-ac','1','-i','-','-c:a','libvorbis','-q:a','5',D+name+'.ogg'],input=x.astype(np.float32).tobytes(),check=True)
    print(name, len(x)/SR)
def env(n, a, r, shape=2.0):
    e=np.ones(n); ia=int(a*SR); ir=int(r*SR)
    if ia: e[:ia]=(0.5-0.5*np.cos(np.linspace(0,np.pi,ia)))**shape
    if ir: e[-ir:]=(0.5+0.5*np.cos(np.linspace(0,np.pi,ir)))**shape
    return e
rng=np.random.default_rng(7)

# 1) Boomerang whirr: a loop of swishes at ~7/s, alternating clips and pitch, seamless 1.0 s.
sw=[load('swish_light_1',f'asetrate={SR}*{p},aresample={SR}') for p in (0.85,0.95)]+[load('swish_light_2',f'asetrate={SR}*{p},aresample={SR}') for p in (0.9,1.0)]
L=SR; out=np.zeros(L); n=7
for i in range(n):
    s=sw[i%4]*(0.8+0.2*((i%2)==0)); st=int(i*L/n)
    idx=(st+np.arange(len(s)))%L
    np.add.at(out,idx,s)
# a low air "woo" under it: lowpassed noise with 7 Hz throb
noise=rng.standard_normal(L)
import scipy.signal as sg
b,a=sg.butter(2,[200/(SR/2),900/(SR/2)],'band'); w=sg.lfilter(b,a,np.tile(noise,2))[L:]
t=np.arange(L)/SR; w*=0.5+0.5*np.sin(2*np.pi*7*t)**2
out=out/np.max(np.abs(out))+0.35*w/np.max(np.abs(w))
save('boomerang_whirr_loop',out,0.8)

# 2) Snake: long louder hiss (one-shot ~1.3 s) and a hiss loop that follows the snake.
h=load('snake_hiss','atempo=0.5,atempo=0.85')   # ~1.3 s, same pitch
h*=env(len(h),0.04,0.35,1.0)
save('snake_hiss_long',h,0.95)
core=load('snake_hiss','atempo=0.5')
mid=core[int(0.15*len(core)):int(0.85*len(core))]
# seamless loop by crossfading the tail into the head
xf=int(0.12*SR); m=len(mid)
loop=mid[:m-xf].copy(); fade=np.linspace(0,1,xf)
loop[:xf]=mid[:xf]*fade+mid[m-xf:]*(1-fade)
# slithery wobble
t=np.arange(len(loop))/SR; per=len(loop)/SR
loop*=0.8+0.2*np.sin(2*np.pi*round(4*per)/per*t)
save('snake_hiss_loop',loop,0.9)

# 3) Bug hit: a dry chitin crack + short high squeak.
crack=load('hit_flesh_2','highpass=f=900,asetrate=44100*1.35,aresample=44100')[:int(0.12*SR)]
crack*=env(len(crack),0.002,0.06,1.0)
sq=load('bug_squeak','asetrate=44100*1.25,aresample=44100')
a0=np.argmax(np.abs(sq)>0.05*np.max(np.abs(sq))); sq=sq[a0:a0+int(0.22*SR)]*env(int(0.22*SR),0.005,0.12,1.0)[:len(sq[a0:a0+int(0.22*SR)])]
tick=rng.standard_normal(int(0.03*SR))*np.exp(-np.linspace(0,8,int(0.03*SR)))
b,a=sg.butter(2,3000/(SR/2),'high'); tick=sg.lfilter(b,a,tick)
o=np.zeros(int(0.3*SR))
o[:len(crack)]+=crack/np.max(np.abs(crack))
o[:len(tick)]+=0.5*tick/np.max(np.abs(tick))
s0=int(0.03*SR); o[s0:s0+len(sq)]+=0.6*sq/np.max(np.abs(sq))
save('bug_hit',o,0.9)

# 4) Air: a menacing tornado. Swells in slowly, roars in the middle with a deep growl under it, dies down slowly.
for name,dur in (('tornado_swell',1.0),('tornado_swell_long',1.2)):
    x=load('tornado',f'atempo={1.3/dur:.3f}')[:int(dur*SR)]
    n=len(x); t=np.linspace(0,1,n); ts=np.arange(n)/SR
    # an octave down, low-passed: the growl
    low=load('tornado',f'asetrate={SR}*0.5,aresample={SR},atempo={min(2.0,2.6/dur):.3f}')[:n]
    low=np.pad(low,(0,n-len(low)))
    b,a=sg.butter(3,260/(SR/2),'low'); low=sg.lfilter(b,a,low)
    # a sub rumble that climbs a little in pitch as the spin builds, with a slow throb
    f=42+22*np.sin(np.pi*t); sub=np.sin(2*np.pi*np.cumsum(f)/SR)*(0.7+0.3*np.sin(2*np.pi*5*ts))
    b,a=sg.butter(2,[90/(SR/2),500/(SR/2)],'band'); body=sg.lfilter(b,a,x)
    norm=lambda v: v/(np.max(np.abs(v))+1e-9)
    bell=np.sin(np.pi*t)
    y=(0.9*norm(x)*bell**1.4 + 0.7*norm(body)*bell**2.2 + 0.8*norm(low)*bell**1.8 + 0.45*sub*bell**2.5)
    y=np.tanh(1.6*y)*bell**0.4   # a little grit, and still a soft start and end
    save(name,y,0.95)

# 5) Boomerang turn: a rising "fwoop" (a reversed heavy swish) into a light flick, for when it turns for home.
rev=load('swish_heavy_1',f'asetrate={SR}*1.15,aresample={SR}')[::-1]
rev=rev[np.argmax(np.abs(rev)>0.02*np.max(np.abs(rev))):]
flick=load('swish_light_2',f'asetrate={SR}*0.8,aresample={SR}')
o=np.zeros(len(rev)+len(flick))
o[:len(rev)]+=rev/np.max(np.abs(rev))*env(len(rev),0.06,0.02,1.0)
st=max(0,len(rev)-int(0.03*SR)); o[st:st+len(flick)]+=0.8*flick/np.max(np.abs(flick))
o=o[:st+len(flick)]*env(st+len(flick),0.0,0.05,1.0)
save('boomerang_turn',o,0.9)
