// Test-only authenticated SMTP sink. Implicit TLS, ephemeral certificate, loopback only.
import tls from 'node:tls';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { simpleParser } from 'mailparser';

export async function startSmtpSink(onMail) {
  const dir = mkdtempSync(join(tmpdir(), 'foodhub-smtp-'));
  const key = join(dir, 'key.pem'), cert = join(dir, 'cert.pem');
  try {
    execFileSync('openssl', ['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost,IP:127.0.0.1','-keyout',key,'-out',cert], {stdio:'ignore'});
  } catch (e) { rmSync(dir,{recursive:true,force:true}); throw e; }
  const sockets = new Set();
  const server = tls.createServer({key:readFileSync(key),cert:readFileSync(cert)}, socket => {
    sockets.add(socket); socket.on('close',()=>sockets.delete(socket)); socket.on('error',()=>{});
    let buffer='', data=null, authenticated=false, recipients=[], busy=false;
    const reply = s => socket.write(s+'\r\n');
    async function drain() {
      if(busy) return; busy=true;
      try {
        while(buffer.includes('\r\n')) {
          const i=buffer.indexOf('\r\n'), line=buffer.slice(0,i); buffer=buffer.slice(i+2);
          if(data!==null) {
            if(line!=='.') { data.push(line.startsWith('..')?line.slice(1):line); continue; }
            const parsed=await simpleParser(data.join('\r\n')); data=null;
            await onMail({to:[...recipients],from:parsed.from?.text??'',subject:parsed.subject??'',text:parsed.text??'',html:parsed.html||'',attachments:parsed.attachments.map(a=>({filename:a.filename,content:a.content.toString('base64')}))});
            reply('250 accepted'); continue;
          }
          if(/^EHLO /i.test(line)) reply('250-localhost\r\n250 AUTH PLAIN');
          else if(/^AUTH PLAIN /i.test(line)) { authenticated=Buffer.from(line.slice(11),'base64').toString() === '\0fixture\0fixture'; reply(authenticated?'235 authenticated':'535 rejected'); }
          else if(/^QUIT$/i.test(line)) {reply('221 bye');socket.end();}
          else if(!authenticated) reply('530 authentication required');
          else if(/^MAIL FROM:/i.test(line)) {recipients=[];reply('250 OK');}
          else if(/^RCPT TO:/i.test(line)) {const addr=/<([^>]+)>/.exec(line)?.[1]; if(addr?.endsWith('@takatak.example')) {recipients.push(addr);reply('250 OK');} else reply('550 fixture recipient only');}
          else if(/^DATA$/i.test(line)&&recipients.length) {data=[];reply('354 end with dot');}
          else if(/^RSET$/i.test(line)) {recipients=[];data=null;reply('250 OK');}
          else reply('502 unsupported');
        }
      } catch {socket.destroy();} finally {busy=false;}
    }
    socket.setEncoding('utf8'); socket.on('data',chunk=>{buffer+=chunk;if(buffer.length>20_000_000)socket.destroy();else void drain();}); reply('220 localhost SMTP fixture');
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  return {env:{SMTP_HOST:'127.0.0.1',SMTP_PORT:String(server.address().port),SMTP_SECURE:'true',SMTP_USER:'fixture',SMTP_PASS:'fixture',SMTP_TLS_SERVERNAME:'localhost',NODE_EXTRA_CA_CERTS:cert},close(){for(const s of sockets)s.destroy();server.close();rmSync(dir,{recursive:true,force:true});}};
}
