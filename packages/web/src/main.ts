import '@fontsource-variable/inter';
import '@fontsource-variable/literata';
import '@fontsource-variable/literata/wght-italic.css';
import './style.css';
import { startApp } from './app.ts';
import { getToken, login, type WebConfig } from './auth.ts';
import { $ } from './ui.ts';

async function main() {
  const cfg = await (await fetch('/config.json')).json() as WebConfig;
  if (!cfg.local && !(await getToken(cfg))) {
    $('#app').className = 'lone';
    $('#app').innerHTML = '<div class="empty"><img src="/icon.svg" alt="" width="56" height="56"><h1>World building</h1><p>Linked pages, a timeline and maps for the worlds you make up.</p><button class="btn primary">Sign in</button></div>';
    $('#app button').onclick = () => void login(cfg);
    return;
  }
  await startApp(cfg);
}

main().catch((e) => {
  console.error(e);
  $('#app').className = 'lone';
  $('#app').innerHTML = '<div class="empty"><h1>This did not load</h1><p>Check your connection, then try again.</p><button class="btn">Try again</button></div>';
  $('#app button').onclick = () => location.reload();
});
