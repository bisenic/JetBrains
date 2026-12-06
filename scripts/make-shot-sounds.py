"""Builds the shot sounds from clips already in assets/sounds (needs ffmpeg, numpy, scipy):
boomerang_whirr_loop, boomerang_turn, snake_hiss_long, snake_hiss_loop, bug_hit, tornado_swell, tornado_swell_long
(the tornado is synthesized), and with a path argument laser_heat_ray + laser_heat_ray_loop.
Run from the repo root: python scripts/make-shot-sounds.py [heat_ray.mp3]"""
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
import scipy.signal as sg
# Wind cut: on every turn a blade slices the air, a short broad hiss whose band sweeps up as it passes,
# over a steady airy rush that throbs with the spin.
t=np.arange(L)/SR
cut=np.zeros(L)
for i in range(n):
    G=int(0.11*SR); g=rng.standard_normal(G+400)
    lo=rng.uniform(900,1400); b,a=sg.butter(2,[lo/(SR/2),min(0.95,lo*2.6/(SR/2))],'band')
    g=sg.lfilter(b,a,g)[400:]
    e=np.minimum(1,np.linspace(0,1,G)/0.25)*np.exp(-np.linspace(0,5,G))
    st=int(i*L/n+0.02*SR); np.add.at(cut,(st+np.arange(G))%L,g*e*(0.8+0.4*rng.random()))
noise=rng.standard_normal(2*L)
b,a=sg.butter(2,[300/(SR/2),5000/(SR/2)],'band'); rush=sg.lfilter(b,a,noise)[L:]
rush*=0.55+0.45*np.sin(2*np.pi*7*t)**2
b,a=sg.butter(2,[200/(SR/2),900/(SR/2)],'band'); woo=sg.lfilter(b,a,np.tile(noise[:L],2))[L:]
woo*=0.5+0.5*np.sin(2*np.pi*7*t+1.0)**2
nm=lambda v: v/np.max(np.abs(v))
out=0.8*nm(out)+0.75*nm(cut)+0.3*nm(rush)+0.3*nm(woo)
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

# 4) Air: a tornado made from scratch (no whistle, no tube): a broad roar in three bands that swirl out of phase
#    at the spin rate, a deep rumble, gusts and flung debris; it swells in slowly and dies down slowly.
trng=np.random.default_rng(11)
def lp(x,f,o=2): b,a=sg.butter(o,f/(SR/2),'low'); return sg.lfilter(b,a,x)
def hp(x,f,o=2): b,a=sg.butter(o,f/(SR/2),'high'); return sg.lfilter(b,a,x)
def bp(x,f1,f2,o=2): b,a=sg.butter(o,[f1/(SR/2),f2/(SR/2)],'band'); return sg.lfilter(b,a,x)
def norm(v): return v/(np.max(np.abs(v))+1e-9)
def slow_noise(n, hz):  # smooth random 0..1 control signal
    k=max(4,int(n/SR*hz)+3); pts=trng.random(k); t=np.linspace(0,k-1,n)
    from scipy.interpolate import CubicSpline
    return np.clip(CubicSpline(np.arange(k),pts)(t),0,1)
def pink(n):
    w=trng.standard_normal(n); X=np.fft.rfft(w); f=np.fft.rfftfreq(n,1/SR); f[0]=1
    return np.fft.irfft(X/np.sqrt(f),n)
def tornado(dur, spin_hz):
    n=int(dur*SR); t=np.arange(n)/SR; u=t/dur
    pad=int(0.2*SR)
    def mk(fn,*a): return fn(np.concatenate([np.zeros(0),pink(n+pad)]),*a)[pad:]
    brown=lp(np.cumsum(trng.standard_normal(n+pad))[pad:]-0, 90,2); brown=norm(hp(brown,25))
    low=norm(mk(bp,70,260)); mid=norm(mk(bp,250,1100)); high=norm(mk(bp,1100,4200)); air=norm(hp(pink(n),4000))
    # rotation: the bands rise and fall out of phase, like a wall of wind passing round and round
    ph=2*np.pi*np.cumsum(spin_hz*(0.8+0.4*np.sin(np.pi*u)))/SR
    rot_m=0.65+0.35*np.sin(ph); rot_h=0.6+0.4*np.sin(ph+2.1); rot_l=0.8+0.2*np.sin(ph+4.2)
    gust=0.7+0.3*slow_noise(n,2.0)
    body=(1.0*brown*rot_l + 0.9*low*rot_l + 1.0*mid*rot_m + 0.55*high*rot_h + 0.12*air*rot_h)*gust
    # debris: little rustles and knocks flung round, most in the middle
    deb=np.zeros(n); dens=np.sin(np.pi*u)**2
    for i in range(int(dur*38)):
        p=int(trng.random()*n)
        if trng.random()>dens[p]: continue
        L=int(trng.uniform(0.006,0.03)*SR); b=trng.standard_normal(L)*np.exp(-np.linspace(0,trng.uniform(4,9),L))
        deb[p:p+L]+=b[:max(0,min(L,n-p))]*trng.uniform(0.3,1.0)
    deb=bp(deb,600,6000)
    y=body+0.35*norm(deb)*(0.5+0.5*rot_h)
    # menacing swell: slow fade in, big middle, slow fade out
    shape=np.minimum(1,np.minimum(u/0.22,(1-u)/0.28)); shape=np.clip(shape,0,1)
    shape=(0.5-0.5*np.cos(np.pi*shape))*(0.85+0.15*np.sin(np.pi*u))
    y=np.tanh(1.4*norm(y))*shape
    return y
save('tornado_swell',tornado(2.05,3.2),0.95)
save('tornado_swell_long',tornado(2.35,2.6),0.95)

# 5) Boomerang turn: a rising "fwoop" (a reversed heavy swish) into a light flick, for when it turns for home.
rev=load('swish_heavy_1',f'asetrate={SR}*1.15,aresample={SR}')[::-1]
rev=rev[np.argmax(np.abs(rev)>0.02*np.max(np.abs(rev))):]
flick=load('swish_light_2',f'asetrate={SR}*0.8,aresample={SR}')
o=np.zeros(len(rev)+len(flick))
o[:len(rev)]+=rev/np.max(np.abs(rev))*env(len(rev),0.06,0.02,1.0)
st=max(0,len(rev)-int(0.03*SR)); o[st:st+len(flick)]+=0.8*flick/np.max(np.abs(flick))
o=o[:st+len(flick)]*env(st+len(flick),0.0,0.05,1.0)
save('boomerang_turn',o,0.9)

# 6) Idea's laser: cut from the heat-ray effect the team picked (not in the repo); pass its path to rebuild:
#    python scripts/make-shot-sounds.py path/to/heat_ray.mp3
if len(sys.argv) > 1:
    def load_path(path):
        cmd=['ffmpeg','-v','error','-i',path,'-ac','1','-ar',str(SR),'-f','f32le','-']
        return np.frombuffer(subprocess.run(cmd,capture_output=True,check=True).stdout,dtype=np.float32).copy()
    x=load_path(sys.argv[1])
    zap=x[int(0.12*SR):int(1.25*SR)]; save('laser_heat_ray',zap*env(len(zap),0.01,0.3,1.0),0.95)
    sus=x[int(1.3*SR):int(2.75*SR)]; xf=int(0.25*SR); m=len(sus)
    lp_=sus[:m-xf].copy(); f=np.linspace(0,1,xf); lp_[:xf]=sus[:xf]*np.sqrt(f)+sus[m-xf:]*np.sqrt(1-f)
    save('laser_heat_ray_loop',lp_,0.9)
