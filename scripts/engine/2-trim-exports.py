d=open('node_modules/@rhwp/core/rhwp_bg.wasm','rb').read();keep=set(open('build/keep.txt').read().split())
def leb(i):
    r=s=0
    while 1:
        b=d[i];i+=1;r|=(b&127)<<s;s+=7
        if b<128:return r,i
def enc(n):
    o=b''
    while 1:
        b=n&127;n>>=7
        if n:o+=bytes([b|128])
        else:return o+bytes([b])
o=d[:8];i=8
while i<len(d):
    t=d[i];n,j=leb(i+1)
    if t==7:
        c,k=leb(j);out=[]
        for _ in range(c):
            a=k;l,k=leb(k);nm=d[k:k+l].decode();k+=l+1;_x,k=leb(k)
            if nm in keep or nm=='memory':out.append(d[a:k]);keep.discard(nm)
        b=enc(len(out))+b''.join(out);o+=bytes([7])+enc(len(b))+b
        print('exports',c,'->',len(out),'missing',keep)
    else:o+=d[i:j+n]
    i=j+n
open('build/s1.wasm','wb').write(o)
