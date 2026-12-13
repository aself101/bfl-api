import sys,struct
def boxes(b,o,e):
    while o+8<=e:
        sz,t=struct.unpack('>I4s',b[o:o+8]); h=8
        if sz==1: sz=struct.unpack('>Q',b[o+8:o+16])[0]; h=16
        if sz==0: sz=e-o
        yield t.decode('latin1'),o+h,o+sz; o+=sz
for p in sys.argv[1:]:
    b=open(p,'rb').read(); info={'bytes':len(b),'tracks':[]}
    for t,s,e in boxes(b,0,len(b)):
        if t!='moov': continue
        for t2,s2,e2 in boxes(b,s,e):
            if t2=='mvhd':
                v=b[s2]; ts,du=(struct.unpack('>II',b[s2+12:s2+20]) if v==0 else struct.unpack('>IQ',b[s2+20:s2+32])); info['duration_s']=round(du/ts,2)
            if t2=='trak':
                tr={}
                for t3,s3,e3 in boxes(b,s2,e2):
                    if t3=='tkhd':
                        w,h=struct.unpack('>II',b[e3-8:e3]); tr['w'],tr['h']=w>>16,h>>16
                    if t3=='mdia':
                        for t4,s4,e4 in boxes(b,s3,e3):
                            if t4=='hdlr': tr['kind']=b[s4+8:s4+12].decode()
                info['tracks'].append(tr)
    print(p.rsplit('/',1)[-1][:40], info)
