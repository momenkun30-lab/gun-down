// ETC1 decoder: etc1 in.bin w h out.rgb  (raw RGB8 output)
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
static const int tbl[8][4]={{2,8,-2,-8},{5,17,-5,-17},{9,29,-9,-29},{13,42,-13,-42},{18,60,-18,-60},{24,80,-24,-80},{33,106,-33,-106},{47,183,-47,-183}};
static int clamp(int v){return v<0?0:v>255?255:v;}
int main(int c,char**v){
  FILE*f=fopen(v[1],"rb"); int w=atoi(v[2]),h=atoi(v[3]);
  int bw=(w+3)/4,bh=(h+3)/4; size_t n=(size_t)bw*bh*8; uint8_t*src=malloc(n); fread(src,1,n,f); fclose(f);
  uint8_t*out=calloc((size_t)w*h*3,1);
  for(int by=0;by<bh;by++)for(int bx=0;bx<bw;bx++){
    uint8_t*b=src+((size_t)by*bw+bx)*8;
    uint32_t hi=(b[0]<<24)|(b[1]<<16)|(b[2]<<8)|b[3], lo=(b[4]<<24)|(b[5]<<16)|(b[6]<<8)|b[7];
    int diff=(hi>>1)&1, flip=hi&1; int cw1=(hi>>5)&7, cw2=(hi>>2)&7;
    int r1,g1,b1,r2,g2,b2;
    if(diff){
      int R=(hi>>27)&31,G=(hi>>19)&31,B=(hi>>11)&31;
      int dr=(hi>>24)&7,dg=(hi>>16)&7,db=(hi>>8)&7; if(dr>3)dr-=8; if(dg>3)dg-=8; if(db>3)db-=8;
      int R2=R+dr,G2=G+dg,B2=B+db;
      r1=(R<<3)|(R>>2); g1=(G<<3)|(G>>2); b1=(B<<3)|(B>>2);
      r2=(R2<<3)|((R2&31)>>2); g2=(G2<<3)|((G2&31)>>2); b2=(B2<<3)|((B2&31)>>2);
      r2&=255; g2&=255; b2&=255;
    } else {
      r1=((hi>>28)&15)*17; r2=((hi>>24)&15)*17; g1=((hi>>20)&15)*17; g2=((hi>>16)&15)*17; b1=((hi>>12)&15)*17; b2=((hi>>8)&15)*17;
    }
    for(int x=0;x<4;x++)for(int y=0;y<4;y++){
      int i=x*4+y; int msb=(lo>>(i+16))&1, lsb=(lo>>i)&1; int idx=(msb<<1)|lsb;
      int sub = flip ? (y>=2) : (x>=2);
      int m = tbl[sub?cw2:cw1][ idx==0?0: idx==1?1: idx==2?2:3 ];
      // index mapping: 0->+a 1->+b 2->-a 3->-b
      int R0=sub?r2:r1,G0=sub?g2:g1,B0=sub?b2:b1;
      int px=bx*4+x,py=by*4+y; if(px>=w||py>=h)continue;
      uint8_t*o=out+((size_t)py*w+px)*3; o[0]=clamp(R0+m);o[1]=clamp(G0+m);o[2]=clamp(B0+m);
    }
  }
  f=fopen(v[4],"wb"); fwrite(out,1,(size_t)w*h*3,f); fclose(f); return 0;
}
