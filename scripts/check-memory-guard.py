#!/usr/bin/env python3
# KLEAN: read-only guard; no deployment authorization.
import argparse,json,sys
from pathlib import Path

def check(root, min_ram, max_rss, max_swap, baseline):
    def fields(path):
        return dict((k.rstrip(':'),int(v.split()[0])) for k,v in (line.split(None,1) for line in path.read_text().splitlines()) if v.split()[0].isdigit())
    m=fields(root/'meminfo'); v=fields(root/'vmstat')
    rss=sum(fields(p/'status')['VmRSS'] for p in root.iterdir() if p.name.isdigit() and (p/'status').exists() and 'VmRSS' in fields(p/'status'))
    swap=m['SwapTotal']-m['SwapFree']; oom=v['oom_kill']
    return {'available_kib':m['MemAvailable'],'rss_kib':rss,'swap_used_kib':swap,'oom_kill':oom,'pass':m['MemAvailable']>=min_ram and rss<=max_rss and 0<=swap<=max_swap and oom==baseline}

def main():
    p=argparse.ArgumentParser(); p.add_argument('--proc',type=Path,default=Path('/proc')); p.add_argument('--min-ram-kib',type=int,required=True); p.add_argument('--max-rss-kib',type=int,required=True); p.add_argument('--max-swap-kib',type=int,required=True); p.add_argument('--oom-baseline',type=int,required=True); a=p.parse_args()
    try:
        if min(a.min_ram_kib,a.max_rss_kib,a.max_swap_kib,a.oom_baseline)<0: raise ValueError('negative threshold')
        r=check(a.proc,a.min_ram_kib,a.max_rss_kib,a.max_swap_kib,a.oom_baseline); print(json.dumps(r)); return 0 if r['pass'] else 1
    except (OSError,ValueError,KeyError,IndexError) as e: print(json.dumps({'pass':False,'error':type(e).__name__})); return 2
if __name__=='__main__': sys.exit(main())
