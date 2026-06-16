import { useState, useCallback } from "react";

// ─── SCRIPTS DATA ──────────────────────────────────────────────────────────────

const SCRIPTS = [
  {
    id: "igreja-tm",
    icon: "🏛️",
    label: "Igreja Inteligente",
    badge: "Tampermonkey",
    badgeColor: "#c8a84b",
    desc: "Painel completo de análise e otimização de cobertura de igrejas. Detecta automaticamente todas as suas aldeias, verifica quais possuem Igreja ou Catedral e calcula a cobertura por raio configurável. Sugere onde construir novas igrejas para máxima cobertura. v2.3: exibe nível da Igreja, distância da mais próxima para aldeias descobertas, botão Copiar Resumo e correção de bug no botão Limpar.",
    type: "tampermonkey",
    changes: [
      "Correção: variável clrBtn indefinida em App.run() causava erro silencioso ao cancelar",
      "Novo: exibe nível da Igreja/Catedral na lista de igrejas detectadas",
      "Novo: mostra distância até a igreja mais próxima para aldeias sem cobertura",
      "Novo: botão 'Copiar Resumo' exporta resultado completo para área de transferência",
      "Melhoria: sugestões exibem lista das aldeias que serão cobertas",
    ],
    code: `// ==UserScript==
// @name        TW — Igreja Inteligente v2.3
// @namespace   tw-igreja-inteligente
// @version     2.3.0
// @description Análise e otimização automática de cobertura de igrejas no Tribal Wars
// @author      TW Script Community
// @match       https://*.tribalwars.com.br/game.php*
// @match       https://*.tribalwars.net/game.php*
// @match       https://*.die-staemme.de/game.php*
// @grant       none
// @run-at      document-idle
// ==/UserScript==
(function () {
  'use strict';

  const CONFIG = {
    RAIO_IGREJA: 8,
    DELAY_MS:    500,
    DEBUG:       false
  };

  function aguardarGameData(tentativas, callback) {
    if (typeof game_data !== 'undefined' && game_data.player && game_data.village) {
      callback(); return;
    }
    if (tentativas <= 0) { console.warn('[Igreja Inteligente] game_data não encontrado.'); return; }
    setTimeout(() => aguardarGameData(tentativas - 1, callback), 500);
  }

  aguardarGameData(10, inicializar);

  function inicializar() {
    const SERVER    = \`https://\${location.host}\`;
    const PLAYER_ID = game_data.player.id;

    const Utils = {
      dist(a, b) { return Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2); },
      sleep(ms)  { return new Promise(r => setTimeout(r, ms)); },
      log(...args) { if (CONFIG.DEBUG) console.log('[Igreja Inteligente]', ...args); },
      isAldeiaValida(a) {
        return a != null && a.id != null &&
          a.x != null && !isNaN(Number(a.x)) &&
          a.y != null && !isNaN(Number(a.y));
      },
      escapeHtml(str) {
        return String(str ?? '')
          .replace(/&/g, '&amp;').replace(/</g, '&lt;')
          .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      }
    };

    const API = {
      cancelado: false,
      async getAldeias() {
        const res = await fetch(\`\${SERVER}/interface.php?func=get_villages&player_id=\${PLAYER_ID}\`);
        if (!res.ok) throw new Error(\`Falha ao buscar aldeias (HTTP \${res.status}).\`);
        const data = await res.json();
        const lista = Array.isArray(data) ? data : Object.values(data || {});
        if (!lista.length) throw new Error('Nenhuma aldeia encontrada.');
        return lista.filter(Utils.isAldeiaValida).map(a => ({
          id: String(a.id), name: a.name || \`Aldeia \${a.id}\`,
          x: Number(a.x), y: Number(a.y), points: Number(a.points) || 0
        }));
      },
      async verificarIgreja(villageId) {
        await Utils.sleep(CONFIG.DELAY_MS);
        if (this.cancelado) return { temIgreja: false, temCatedral: false, nivel: 0 };
        try {
          const res = await fetch(\`\${SERVER}/game.php?village=\${villageId}&screen=main\`);
          if (!res.ok) return { temIgreja: false, temCatedral: false, nivel: 0 };
          const html = await res.text();
          const churchLvl  = parseInt(html.match(/"church"\\s*:\\s*"?(\\d+)"?/)?.[1]   ?? '0');
          const churchFLvl = parseInt(html.match(/"church_f"\\s*:\\s*"?(\\d+)"?/)?.[1] ?? '0');
          const temCatedral = churchFLvl > 0;
          const temIgreja   = churchLvl > 0 || temCatedral;
          const nivel       = Math.max(churchLvl, churchFLvl);
          return { temIgreja, temCatedral, nivel };
        } catch (e) {
          Utils.log(\`Erro aldeia \${villageId}:\`, e.message);
          return { temIgreja: false, temCatedral: false, nivel: 0 };
        }
      }
    };

    const Motor = {
      calcularCobertura(aldeias, igrejas) {
        return aldeias.map(a => {
          const ig = igrejas.find(i => i.catedral === true || Utils.dist(a, i) <= CONFIG.RAIO_IGREJA);
          return { ...a, coberta: !!ig };
        });
      },
      sugerirIgrejas(semCobertura) {
        const pool = [...semCobertura], sugestoes = [];
        while (pool.length > 0) {
          let melhor = null, maxCob = 0, lista = [];
          for (const c of pool) {
            const cob = pool.filter(v => Utils.dist(v, c) <= CONFIG.RAIO_IGREJA);
            if (cob.length > maxCob) { maxCob = cob.length; melhor = c; lista = cob; }
          }
          if (!melhor || lista.length === 0) break;
          sugestoes.push({ aldeia: melhor, cobre: lista });
          const ids = new Set(lista.map(v => v.id));
          pool.splice(0, pool.length, ...pool.filter(v => !ids.has(v.id)));
        }
        return sugestoes;
      }
    };

    const UI = {
      panel: null,
      injectCSS() {
        if (document.getElementById('twi-style')) return;
        const s = document.createElement('style'); s.id = 'twi-style';
        s.textContent = \`
          #twi-panel{position:fixed;top:70px;right:12px;width:340px;max-height:82vh;
            background:linear-gradient(175deg,#f5e6c0,#e8d39a);border:2px solid #8b5e0e;
            border-radius:6px;box-shadow:4px 6px 18px rgba(0,0,0,.6);z-index:99999;
            font:11px/1.4 Verdana,sans-serif;color:#2d1e08;display:flex;flex-direction:column;}
          #twi-head{background:#8b5e0e;color:#f5e6c0;padding:8px 12px;font-weight:bold;font-size:12px;
            display:flex;justify-content:space-between;align-items:center;cursor:move;user-select:none;}
          #twi-body{padding:10px;overflow-y:auto;flex:1;}
          .twi-btn{background:#8b5e0e;color:#f5e6c0;border:1px solid #5f3f06;border-radius:3px;
            padding:5px 10px;cursor:pointer;font-size:11px;margin:2px;}
          .twi-btn:hover{background:#b07a1c;}.twi-btn-g{background:#3a7a3a;}.twi-btn-g:hover{background:#4a9a4a;}
          .twi-btn-r{background:#8b1a1a;}.twi-btn-r:hover{background:#b02020;}
          .twi-bar{background:#8b5e0e22;padding:6px;border-radius:3px;margin-bottom:8px;text-align:center;font-weight:bold;}
          .twi-info{font-size:10px;color:#8b5e0e;background:#8b5e0e11;border-radius:3px;padding:4px 8px;margin-bottom:8px;}
          .twi-village{padding:4px 6px;margin:2px 0;border-radius:3px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:2px;}
          .twi-ok{background:#d4edda;border-left:3px solid #28a745;}
          .twi-err{background:#f8d7da;border-left:3px solid #dc3545;}
          .twi-iglesia{background:#dce8f8;border-left:3px solid #2980b9;}
          .twi-tip{background:#fff3cd;border-left:3px solid #ffc107;padding:5px;margin:3px 0;font-size:10px;border-radius:3px;}
          .twi-tip ul{margin:3px 0 0 16px;padding:0;}
          .twi-h4{margin:8px 0 4px;font-size:11px;color:#8b5e0e;border-bottom:1px solid #8b5e0e44;padding-bottom:2px;}
          .twi-prog{width:100%;background:#ddd;border-radius:3px;height:7px;margin:5px 0;}
          .twi-prog-bar{background:#8b5e0e;height:100%;border-radius:3px;transition:width .3s;}
          .twi-coord{color:#888;font-size:10px;white-space:nowrap;}
          .twi-dist{color:#c0392b;font-size:9px;white-space:nowrap;font-style:italic;}
          .twi-nivel{color:#2980b9;font-size:9px;}
        \`; document.head.appendChild(s);
      },
      build() {
        document.getElementById('twi-panel')?.remove();
        this.injectCSS();
        this.panel = document.createElement('div'); this.panel.id = 'twi-panel';
        const nomeJogador = Utils.escapeHtml(game_data.player.name);
        this.panel.innerHTML = \`
          <div id="twi-head">🏛️ Igreja Inteligente v2.3
            <button id="twi-x" style="background:none;border:none;color:#f5e6c0;cursor:pointer;font-size:16px;line-height:1">×</button>
          </div>
          <div id="twi-body">
            <div class="twi-bar" id="twi-bar">Clique em Analisar para iniciar</div>
            <div class="twi-info">Jogador: <strong>\${nomeJogador}</strong> · Raio: <strong id="twi-raio-display">\${CONFIG.RAIO_IGREJA}</strong> tiles</div>
            <div style="margin:6px 0;display:flex;align-items:center;gap:6px">
              <label>Raio da Igreja:</label>
              <input id="twi-raio" type="number" value="\${CONFIG.RAIO_IGREJA}" min="1" max="20"
                style="width:48px;border:1px solid #8b5e0e;border-radius:3px;padding:2px 4px">
              <span style="font-size:10px;color:#8b5e0e">tiles</span>
            </div>
            <div style="margin:4px 0">
              <button class="twi-btn twi-btn-g" id="twi-run">🔍 Analisar Cobertura</button>
              <button class="twi-btn twi-btn-r" id="twi-cancel" style="display:none">⛔ Cancelar</button>
              <button class="twi-btn" id="twi-clr" style="display:none">🗑️ Limpar</button>
            </div>
            <div id="twi-out"></div>
          </div>\`;
        document.body.appendChild(this.panel);
        document.getElementById('twi-x').onclick = () => { API.cancelado = true; this.panel?.remove(); this.panel = null; };
        document.getElementById('twi-run').onclick = () => App.run();
        document.getElementById('twi-cancel').onclick = () => { API.cancelado = true; };
        document.getElementById('twi-clr').onclick = () => {
          document.getElementById('twi-out').innerHTML = '';
          document.getElementById('twi-bar').textContent = 'Aguardando análise…';
          document.getElementById('twi-clr').style.display = 'none';
        };
        document.getElementById('twi-raio').oninput = e => {
          const el = document.getElementById('twi-raio-display');
          if (el) el.textContent = e.target.value || CONFIG.RAIO_IGREJA;
        };
        this._drag(this.panel, document.getElementById('twi-head'));
      },
      _drag(el, handle) {
        let sX, sY, oT, oL;
        handle.onmousedown = e => {
          if (e.target.tagName === 'BUTTON') return;
          e.preventDefault(); sX = e.clientX; sY = e.clientY; oT = el.offsetTop; oL = el.offsetLeft;
          document.onmouseup = () => { document.onmouseup = document.onmousemove = null; };
          document.onmousemove = e => { el.style.top = \`\${oT + e.clientY - sY}px\`; el.style.left = \`\${oL + e.clientX - sX}px\`; el.style.right = 'auto'; };
        };
      },
      loading(msg) {
        document.getElementById('twi-out').innerHTML = \`
          <div style="text-align:center;padding:18px;color:#8b5e0e">⏳ \${Utils.escapeHtml(msg)}</div>
          <div class="twi-prog"><div class="twi-prog-bar" id="twi-pb" style="width:0%"></div></div>
          <div id="twi-pt" style="font-size:10px;color:#666">Aguarde…</div>
        \`;
      },
      progress(pct, txt) {
        const b = document.getElementById('twi-pb'), t = document.getElementById('twi-pt');
        if (b) b.style.width = \`\${Math.min(100, Math.max(0, pct))}%\`;
        if (t) t.textContent = txt;
      },
      setBar(txt) { const b = document.getElementById('twi-bar'); if (b) b.textContent = txt; },
      render(aldeias, igrejas, sugestoes) {
        const ok  = aldeias.filter(a =>  a.coberta);
        const err = aldeias.filter(a => !a.coberta);
        const pct = aldeias.length > 0 ? Math.round(ok.length / aldeias.length * 100) : 0;
        this.setBar(\`Cobertura: \${ok.length}/\${aldeias.length} (\${pct}%) · Raio: \${CONFIG.RAIO_IGREJA}\`);

        let h = '';

        if (err.length) {
          h += \`<div class="twi-h4">🔴 Sem Cobertura (\${err.length})</div>\`;
          err.forEach(a => {
            // find nearest church and distance
            let distStr = '';
            if (igrejas.length > 0) {
              const best = igrejas.reduce((b, ig) => {
                const d = Utils.dist(a, ig);
                return d < b.d ? { ig, d } : b;
              }, { ig: null, d: Infinity });
              if (best.ig) {
                const tipo = best.ig.catedral ? 'Catedral' : 'Igreja';
                distStr = \`<span class="twi-dist">↔ \${best.d.toFixed(1)} tiles da \${tipo} mais próxima</span>\`;
              }
            }
            h += \`<div class="twi-village twi-err">
              <span>\${Utils.escapeHtml(a.name)}</span>
              <span class="twi-coord">(\${a.x}|\${a.y})</span>
              \${distStr}
            </div>\`;
          });

          if (sugestoes.length) {
            h += \`<div class="twi-h4">💡 Onde construir (\${sugestoes.length} sugestão/ões)</div>\`;
            sugestoes.forEach((s, i) => {
              const cobreNomes = s.cobre.map(v => Utils.escapeHtml(v.name)).join(', ');
              h += \`<div class="twi-tip">
                <strong>\${i + 1}. \${Utils.escapeHtml(s.aldeia.name)}</strong>
                <span class="twi-coord">(\${s.aldeia.x}|\${s.aldeia.y})</span>
                — cobre \${s.cobre.length} aldeia(s)<br>
                <ul>\${s.cobre.map(v => \`<li>\${Utils.escapeHtml(v.name)} (\${v.x}|\${v.y})</li>\`).join('')}</ul>
              </div>\`;
            });
          }
        } else {
          h += \`<div style="text-align:center;color:#28a745;padding:15px;font-size:13px;font-weight:bold">✅ Todas as aldeias têm cobertura de Igreja!</div>\`;
        }

        if (igrejas.length) {
          h += \`<div class="twi-h4">🏛️ Igrejas detectadas (\${igrejas.length})</div>\`;
          igrejas.forEach(ig => {
            const tipo = ig.catedral
              ? \`Catedral Nível \${ig.nivel}\`
              : \`Igreja Nível \${ig.nivel || '?'}\`;
            h += \`<div class="twi-village twi-iglesia">
              <span>\${Utils.escapeHtml(ig.name)}</span>
              <span class="twi-coord">(\${ig.x}|\${ig.y})</span>
              <span class="twi-nivel">\${tipo}</span>
            </div>\`;
          });
        }

        if (ok.length) {
          h += \`<div class="twi-h4">🟢 Com Cobertura (\${ok.length})</div>\`;
          ok.forEach(a => {
            h += \`<div class="twi-village twi-ok">
              <span>\${Utils.escapeHtml(a.name)}</span>
              <span class="twi-coord">(\${a.x}|\${a.y})</span>
            </div>\`;
          });
        }

        // Copy summary button
        h += \`<button class="twi-btn" id="twi-copy" style="margin-top:8px;width:100%">📋 Copiar Resumo</button>\`;

        document.getElementById('twi-out').innerHTML = h;
        const clrBtn = document.getElementById('twi-clr');
        if (clrBtn) clrBtn.style.display = 'inline-block';

        // Bind copy button
        document.getElementById('twi-copy')?.addEventListener('click', () => {
          const linhas = [
            '=== COBERTURA DE IGREJAS ===',
            \`Total: \${aldeias.length} aldeias | Cobertas: \${ok.length} (\${pct}%) | Raio: \${CONFIG.RAIO_IGREJA}\`,
          ];
          if (igrejas.length) {
            linhas.push('\\nIGREJAS DETECTADAS:');
            igrejas.forEach(ig => linhas.push(\`  • \${ig.name} (\${ig.x}|\${ig.y}) — \${ig.catedral ? 'Catedral' : 'Igreja'} Nível \${ig.nivel || '?'}\`));
          }
          if (err.length) {
            linhas.push('\\nSEM COBERTURA:');
            err.forEach(a => linhas.push(\`  • \${a.name} (\${a.x}|\${a.y})\`));
          }
          if (sugestoes.length) {
            linhas.push('\\nSUGESTÕES DE NOVA IGREJA:');
            sugestoes.forEach((s, i) => linhas.push(\`  \${i + 1}. \${s.aldeia.name} (\${s.aldeia.x}|\${s.aldeia.y}) → cobre \${s.cobre.length} aldeia(s)\`));
          }
          navigator.clipboard.writeText(linhas.join('\\n'))
            .then(() => alert('✅ Resumo copiado para a área de transferência!'))
            .catch(() => alert('Erro ao copiar. Use Ctrl+C manualmente.'));
        });
      }
    };

    const App = {
      running: false,
      async run() {
        if (this.running) return;
        this.running = true; API.cancelado = false;
        // FIX v2.3: clrBtn was used without being declared in the original — fixed here
        const runBtn    = document.getElementById('twi-run');
        const cancelBtn = document.getElementById('twi-cancel');
        const clrBtn    = document.getElementById('twi-clr');
        if (runBtn)    runBtn.style.display    = 'none';
        if (cancelBtn) cancelBtn.style.display = 'inline-block';
        if (clrBtn)    clrBtn.style.display    = 'none';

        const raioInput = parseInt(document.getElementById('twi-raio').value);
        CONFIG.RAIO_IGREJA = (raioInput >= 1 && raioInput <= 20) ? raioInput : 8;
        UI.loading('Buscando aldeias…');
        try {
          const aldeias = await API.getAldeias();
          UI.progress(10, \`\${aldeias.length} aldeias encontradas\`);
          if (API.cancelado) throw new Error('__cancelado__');

          const igrejas = [];
          for (let i = 0; i < aldeias.length; i++) {
            if (API.cancelado) throw new Error('__cancelado__');
            UI.progress(10 + Math.round((i / aldeias.length) * 75), \`Verificando \${i + 1}/\${aldeias.length}…\`);
            const { temIgreja, temCatedral, nivel } = await API.verificarIgreja(aldeias[i].id);
            if (temIgreja || temCatedral) igrejas.push({ ...aldeias[i], catedral: temCatedral, nivel });
          }
          if (API.cancelado) throw new Error('__cancelado__');

          UI.progress(90, \`\${igrejas.length} igrejas detectadas. Calculando…\`);
          await Utils.sleep(100);
          const resultado  = Motor.calcularCobertura(aldeias, igrejas);
          const sugestoes  = Motor.sugerirIgrejas(resultado.filter(a => !a.coberta));
          UI.progress(100, 'Concluído!');
          await Utils.sleep(350);
          UI.render(resultado, igrejas, sugestoes);
        } catch (err) {
          const cancelado = err.message === '__cancelado__';
          if (!cancelado) console.error('[Igreja Inteligente] Erro:', err);
          document.getElementById('twi-out').innerHTML = cancelado
            ? \`<div style="color:#8b5e0e;padding:10px;background:#f5e6c022;border-radius:4px">⛔ Análise cancelada.</div>\`
            : \`<div style="color:#c0392b;padding:10px;background:#f8d7da;border-radius:4px;border-left:3px solid #dc3545">❌ Erro: \${Utils.escapeHtml(err.message)}</div>\`;
          if (!cancelado) UI.setBar('Erro — tente novamente');
        } finally {
          this.running = false;
          if (runBtn)    runBtn.style.display    = 'inline-block';
          if (cancelBtn) cancelBtn.style.display = 'none';
        }
      }
    };

    const btn = document.createElement('a');
    btn.title = 'Igreja Inteligente v2.3'; btn.innerHTML = '🏛️';
    btn.style.cssText = 'cursor:pointer;margin:0 6px;font-size:17px;text-decoration:none;opacity:.85;';
    btn.onmouseenter = () => { btn.style.opacity = '1'; };
    btn.onmouseleave = () => { btn.style.opacity = '.85'; };
    btn.onclick = () => {
      if (UI.panel && document.getElementById('twi-panel')) { API.cancelado = true; UI.panel.remove(); UI.panel = null; }
      else { UI.build(); }
    };
    const anchor = document.querySelector('#menu_row2 td:last-child') || document.querySelector('#navbar');
    if (anchor) anchor.appendChild(btn);
  }
})();`,
  },
  {
    id: "igreja-bm",
    icon: "🔖",
    label: "Igreja (Bookmarklet)",
    badge: "Barra de Endereços",
    badgeColor: "#5a8a5a",
    desc: "Versão simplificada para uso direto na barra de endereços. Solicita as coordenadas das suas igrejas e exibe relatório em alerta. Sem instalação necessária.",
    type: "bookmarklet",
    changes: [],
    code: `javascript:(function(){
  if(typeof game_data==='undefined'){alert('⚠️ Abra o Tribal Wars em uma aldeia antes de usar!');return;}
  const SERVER='https://'+location.host;
  const RAIO=parseInt(prompt('Raio de cobertura da Igreja (padrão: 8)','8'))||8;
  function dist(a,b){return Math.sqrt((a.x-b.x)**2+(a.y-b.y)**2);}
  function sugerir(pool){
    const res=[],rest=[...pool];
    while(rest.length){
      let best=null,max=0,lista=[];
      for(const c of rest){const cob=rest.filter(v=>dist(v,c)<=RAIO);if(cob.length>max){max=cob.length;best=c;lista=cob;}}
      if(!best)break;res.push({...best,cobre:lista.length,nomes:lista.map(v=>v.name+' ('+v.x+'|'+v.y+')')});
      const ids=new Set(lista.map(v=>v.id));rest.splice(0,rest.length,...rest.filter(v=>!ids.has(v.id)));
    }
    return res;
  }
  fetch(SERVER+'/interface.php?func=get_villages&player_id='+game_data.player.id)
    .then(r=>{if(!r.ok)throw new Error('HTTP '+r.status);return r.json();})
    .then(data=>{
      const aldeias=Array.isArray(data)?data:Object.values(data||{});
      if(!aldeias.length){alert('Nenhuma aldeia encontrada.');return;}
      const norm=aldeias.map(a=>({...a,x:Number(a.x),y:Number(a.y)}));
      const raw=prompt('Você tem '+norm.length+' aldeias.\\n\\nDigite as coordenadas das suas Igrejas (ex: 500|500, 510|510):');
      if(raw===null)return;
      const igrejas=raw.split(',').map(s=>{const m=s.trim().match(/(\\d+)\\|(\\d+)/);return m?{x:+m[1],y:+m[2]}:null;}).filter(Boolean);
      if(!igrejas.length){alert('Nenhuma coordenada válida inserida.');return;}
      const resultado=norm.map(a=>({...a,coberta:igrejas.some(ig=>dist(a,ig)<=RAIO)}));
      const ok=resultado.filter(a=>a.coberta),err=resultado.filter(a=>!a.coberta);
      const sug=sugerir(err),pct=Math.round(ok.length/norm.length*100);
      let msg='╔══════════════════════════╗\\n║ TW — ANÁLISE DE IGREJAS  ║\\n╚══════════════════════════╝\\n'
        +' 📊 Total de aldeias : '+norm.length+'\\n'
        +' ✅ Com cobertura   : '+ok.length+' ('+pct+'%)\\n'
        +' ❌ Sem cobertura   : '+err.length+'\\n\\n';
      if(err.length){
        msg+='── ALDEIAS SEM COBERTURA ──\\n';
        err.forEach(a=>{msg+=' • '+a.name+' ('+a.x+'|'+a.y+')\\n';});
        msg+='\\n── SUGESTÕES DE NOVA IGREJA ──\\n';
        sug.forEach((s,i)=>{msg+=' '+(i+1)+'. '+s.name+' ('+s.x+'|'+s.y+') → cobre '+s.cobre+' aldeia(s)\\n';});
      }else{msg+='🎉 Todas as aldeias têm cobertura de Igreja!';}
      alert(msg);
    }).catch(e=>alert('Erro ao buscar dados: '+e.message));
})();`,
  },
  {
    id: "mercado-tm",
    icon: "🏪",
    label: "Mercado Casual Auto-Venda",
    badge: "Tampermonkey",
    badgeColor: "#c8a84b",
    desc: "Analisa recursos excedentes da aldeia e automatiza vendas no Mercado Casual. v1.1: configuração de mínimo a manter por recurso (evita vender recursos necessários para construção), cálculo de excedente mais conservador e melhor recuperação após redirecionamento.",
    type: "tampermonkey",
    changes: [
      "Novo: campo 'Mínimo a manter' por recurso — nunca vende abaixo desse valor absoluto",
      "Melhoria: cálculo de excedente agora respeita o mínimo configurado antes do threshold",
      "Melhoria: ao retomar após redirecionamento, re-analisa os recursos antes de executar",
      "Melhoria: validação mais robusta dos campos de formulário do mercado",
    ],
    code: `// ==UserScript==
// @name        TW — Mercado Casual Auto-Venda v1.1
// @namespace   tw-mercado-casual-venda
// @version     1.1.0
// @description Automatiza venda de recursos excedentes no Mercado Casual do Tribal Wars BR
// @author      Script Vault — victorgare
// @match       https://*.tribalwars.com.br/game.php*
// @grant       none
// @run-at      document-idle
// ==/UserScript==
(function () {
  'use strict';

  function aguardar(tentativas, cb) {
    if (typeof game_data !== 'undefined' && game_data.village && game_data.player) { cb(); return; }
    if (tentativas <= 0) { console.warn('[TW-Sell] game_data não encontrado.'); return; }
    setTimeout(() => aguardar(tentativas - 1, cb), 500);
  }
  aguardar(10, inicializar);

  function inicializar() {
    const CONFIG = {
      thresholdVenda:    { wood: 0.80, stone: 0.80, iron: 0.90 },
      ratioMinimo:       { wood: 0.90, stone: 0.90, iron: 1.10 },
      // NEW v1.1: minimum absolute amount to always keep (0 = disabled)
      minManter:         { wood: 5000, stone: 5000, iron: 8000 },
      receberPreferencia: ['iron', 'stone', 'wood'],
      pctExcedente:  0.80,
      delayMin:       200,
      delayMax:       500,
      confirmarAntes: true,
      armazem:          0,
    };

    const RECURSOS = {
      wood:  { nome: 'Madeira', emoji: '🪵' },
      stone: { nome: 'Argila',  emoji: '🧱' },
      iron:  { nome: 'Ferro',   emoji: '⚙️' },
    };

    const SERVER = \`https://\${location.host}\`;
    let stopScript = false;

    const log        = msg => console.log(\`[TW-Sell] \${msg}\`);
    const delay      = (min, max) => new Promise(r => setTimeout(r, Math.round(min + Math.random() * (max - min))));
    const escapeHtml = str => String(str ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');

    function lerRecursosAtuais() {
      const v = game_data.village;
      return {
        wood:  parseInt(v.wood  ?? v.resources?.wood  ?? 0),
        stone: parseInt(v.stone ?? v.resources?.stone ?? 0),
        iron:  parseInt(v.iron  ?? v.resources?.iron  ?? 0),
      };
    }

    function lerCapacidadeArmazem() {
      if (CONFIG.armazem > 0) return CONFIG.armazem;
      const v = game_data.village;
      const cap = parseInt(v.storage_max ?? v.storage ?? v.res_max ?? v.resources_max?.wood ?? 0);
      return cap > 0 ? cap : 30000;
    }

    function analisarRecursos() {
      const atual = lerRecursosAtuais(), armazem = lerCapacidadeArmazem();
      const analise = [];
      for (const [res, info] of Object.entries(RECURSOS)) {
        const qtd       = atual[res];
        const pct       = qtd / armazem;
        const threshold = CONFIG.thresholdVenda[res];
        const minManter = CONFIG.minManter[res] || 0;

        // NEW v1.1: respect absolute minimum before calculating excess
        const baseVenda    = Math.max(Math.floor(armazem * threshold), minManter);
        const excedente    = Math.max(0, qtd - baseVenda);
        const aVender      = Math.floor(excedente * CONFIG.pctExcedente);

        let recomendacao, justificativa, risco;
        if (pct >= threshold && qtd > minManter && aVender > 0) {
          recomendacao = 'VENDER';
          justificativa = \`\${Math.round(pct * 100)}% do armazém — acima do threshold de \${Math.round(threshold * 100)}%\`;
          risco = pct >= 0.95 ? 'ALTO' : 'BAIXO';
        } else if (pct >= threshold && (qtd <= minManter || aVender === 0)) {
          recomendacao = 'AGUARDAR';
          justificativa = \`Threshold atingido mas mínimo de \${minManter.toLocaleString()} deve ser mantido\`;
          risco = 'BAIXO';
        } else if (pct >= 0.60) {
          recomendacao = 'AGUARDAR';
          justificativa = \`\${Math.round(pct * 100)}% do armazém — abaixo do threshold de \${Math.round(threshold * 100)}%\`;
          risco = 'BAIXO';
        } else {
          recomendacao = 'MANTER';
          justificativa = \`\${Math.round(pct * 100)}% do armazém — necessário para construção\`;
          risco = 'BAIXO';
        }

        const receberTipo  = CONFIG.receberPreferencia.find(r => r !== res) ?? 'iron';
        analise.push({
          res, info, qtd, armazem, pct, excedente, aVender, minManter,
          recomendacao, justificativa, risco, receberTipo,
          ratio: CONFIG.ratioMinimo[res],
          aReceberQtd: Math.floor(aVender * CONFIG.ratioMinimo[res]),
        });
      }
      return { analise, armazem };
    }

    async function navegarParaMercado(villageId) {
      window.location.href = \`\${SERVER}/game.php?village=\${villageId}&screen=market&mode=sell\`;
    }

    async function postarOferta(item) {
      if (stopScript) return false;
      const params = new URLSearchParams(window.location.search);
      if (params.get('screen') !== 'market') {
        log('Não está na tela de mercado. Redirecionando…');
        await navegarParaMercado(game_data.village.id);
        return false;
      }
      log(\`Postando: \${item.aVender} \${item.res} → \${item.aReceberQtd} \${item.receberTipo}\`);

      const form = document.querySelector('#market_sell_form')
        || document.querySelector('form[name="market_sell"]')
        || document.querySelector('form');
      if (!form) { log('⚠️ Formulário de venda não encontrado.'); return false; }

      const selVenderTipo = form.querySelector('[name="res_sell_type"]') || form.querySelector('select');
      if (selVenderTipo) { selVenderTipo.value = item.res; selVenderTipo.dispatchEvent(new Event('change', { bubbles: true })); }

      const inputVenderQtd = form.querySelector('[name="res_sell_amount"]') || form.querySelector('input[type="number"]');
      if (!inputVenderQtd) { log('⚠️ Campo de quantidade não encontrado.'); return false; }
      inputVenderQtd.value = item.aVender;
      inputVenderQtd.dispatchEvent(new Event('input',  { bubbles: true }));
      inputVenderQtd.dispatchEvent(new Event('change', { bubbles: true }));

      await delay(CONFIG.delayMin, CONFIG.delayMax);

      const selReceberTipo = form.querySelector('[name="res_buy_type"]') || form.querySelectorAll('select')[1];
      if (selReceberTipo) { selReceberTipo.value = item.receberTipo; selReceberTipo.dispatchEvent(new Event('change', { bubbles: true })); }

      const inputReceberQtd = form.querySelector('[name="res_buy_amount"]') || form.querySelectorAll('input[type="number"]')[1];
      if (inputReceberQtd) {
        inputReceberQtd.value = item.aReceberQtd;
        inputReceberQtd.dispatchEvent(new Event('input',  { bubbles: true }));
        inputReceberQtd.dispatchEvent(new Event('change', { bubbles: true }));
        await delay(CONFIG.delayMin, CONFIG.delayMax);
      }

      if (CONFIG.confirmarAntes) {
        const ok = confirm(
          \`[TW-Sell] Confirmar oferta no Mercado Casual?\\n\\n\`
          + \`Vender : \${item.aVender.toLocaleString()} \${RECURSOS[item.res].nome}\\n\`
          + \`Receber: \${item.aReceberQtd.toLocaleString()} \${RECURSOS[item.receberTipo]?.nome}\\n\`
          + \`Ratio  : \${item.ratio}\\n\\nOK para confirmar, Cancelar para pular.\`
        );
        if (!ok) { log(\`Oferta de \${item.res} cancelada.\`); return false; }
      }

      await delay(CONFIG.delayMin, CONFIG.delayMax);
      if (stopScript) return false;

      const btnSubmit = form.querySelector('[type="submit"]') || form.querySelector('button:not([type="button"])');
      if (btnSubmit) { btnSubmit.click(); log(\`✅ Oferta submetida: \${item.aVender} \${item.res}\`); return true; }
      log('⚠️ Botão de submissão não encontrado.'); return false;
    }

    const UI = {
      panel: null,
      injectCSS() {
        if (document.getElementById('twsell-style')) return;
        const s = document.createElement('style'); s.id = 'twsell-style';
        s.textContent = \`
          #twsell-panel{position:fixed;top:70px;left:12px;width:360px;max-height:85vh;
            background:linear-gradient(175deg,#f5e6c0,#e8d39a);border:2px solid #8b5e0e;
            border-radius:6px;box-shadow:4px 6px 18px rgba(0,0,0,.65);z-index:99999;
            font:11px/1.4 Verdana,sans-serif;color:#2d1e08;display:flex;flex-direction:column;}
          #twsell-head{background:#8b5e0e;color:#f5e6c0;padding:8px 12px;font-weight:bold;font-size:12px;
            display:flex;justify-content:space-between;align-items:center;cursor:move;user-select:none;}
          #twsell-body{padding:10px;overflow-y:auto;flex:1;}
          .twsell-btn{background:#8b5e0e;color:#f5e6c0;border:1px solid #5f3f06;border-radius:3px;
            padding:5px 10px;cursor:pointer;font-size:11px;margin:2px;transition:background .15s;}
          .twsell-btn:hover{background:#b07a1c;}.twsell-btn-g{background:#3a7a3a;}.twsell-btn-g:hover{background:#4a9a4a;}
          .twsell-btn-r{background:#8b1a1a;}.twsell-btn-r:hover{background:#b02020;}
          .twsell-card{background:#fffbf0;border:1px solid #8b5e0e44;border-radius:4px;padding:8px;margin-bottom:6px;}
          .twsell-card-vender{border-left:3px solid #27ae60;}.twsell-card-aguardar{border-left:3px solid #f39c12;}
          .twsell-card-manter{border-left:3px solid #95a5a6;}
          .twsell-row{display:flex;justify-content:space-between;align-items:center;padding:2px 0;}
          .twsell-label{color:#5a3e10;font-size:10px;}.twsell-val{font-weight:bold;color:#8b5e0e;}
          .twsell-tag{font-size:9px;font-weight:bold;padding:1px 5px;border-radius:10px;color:#fff;}
          .twsell-tag-v{background:#27ae60;}.twsell-tag-a{background:#f39c12;}.twsell-tag-m{background:#95a5a6;}
          .twsell-bar{background:#8b5e0e22;padding:6px;border-radius:3px;margin-bottom:8px;text-align:center;font-weight:bold;}
          .twsell-info{font-size:10px;color:#8b5e0e;background:#8b5e0e11;border-radius:3px;padding:4px 8px;margin-bottom:8px;}
          .twsell-sep{border:none;border-top:1px solid #8b5e0e33;margin:8px 0;}
          .twsell-h4{margin:8px 0 4px;font-size:11px;color:#8b5e0e;border-bottom:1px solid #8b5e0e33;padding-bottom:2px;}
          .twsell-cfg-row{display:flex;align-items:center;gap:6px;margin:3px 0;font-size:11px;}
          .twsell-cfg-row label{width:160px;color:#5a3e10;}
          .twsell-cfg-row input,.twsell-cfg-row select{flex:1;border:1px solid #8b5e0e;border-radius:3px;
            padding:2px 4px;background:#fffbf0;font-size:11px;font-family:Verdana,sans-serif;}
        \`; document.head.appendChild(s);
      },
      build() {
        document.getElementById('twsell-panel')?.remove();
        this.injectCSS();
        this.panel = document.createElement('div'); this.panel.id = 'twsell-panel';
        const nomeJogador = escapeHtml(game_data.player.name);
        const nomeAldeia  = escapeHtml(game_data.village.name);
        this.panel.innerHTML = \`
          <div id="twsell-head">🏪 Mercado Casual — Auto-Venda v1.1
            <button id="twsell-x" style="background:none;border:none;color:#f5e6c0;cursor:pointer;font-size:16px;line-height:1">×</button>
          </div>
          <div id="twsell-body">
            <div class="twsell-bar" id="twsell-bar">Clique em Analisar para iniciar</div>
            <div class="twsell-info">👤 \${nomeJogador} · 🏡 <strong>\${nomeAldeia}</strong></div>
            <div class="twsell-h4">⚙️ Configurações</div>
            <div class="twsell-cfg-row"><label>Armazém (0 = auto):</label>
              <input id="twsell-armazem" type="number" value="\${CONFIG.armazem}" min="0" max="999999"></div>
            <div class="twsell-cfg-row"><label>Threshold Madeira (%):</label>
              <input id="twsell-thr-wood"  type="number" value="\${Math.round(CONFIG.thresholdVenda.wood  * 100)}" min="50" max="99"></div>
            <div class="twsell-cfg-row"><label>Threshold Argila (%):</label>
              <input id="twsell-thr-stone" type="number" value="\${Math.round(CONFIG.thresholdVenda.stone * 100)}" min="50" max="99"></div>
            <div class="twsell-cfg-row"><label>Threshold Ferro (%):</label>
              <input id="twsell-thr-iron"  type="number" value="\${Math.round(CONFIG.thresholdVenda.iron  * 100)}" min="50" max="99"></div>
            <div class="twsell-h4">🔒 Mínimo a manter (absoluto)</div>
            <div class="twsell-cfg-row"><label>🪵 Madeira:</label>
              <input id="twsell-min-wood"  type="number" value="\${CONFIG.minManter.wood}"  min="0" max="999999"></div>
            <div class="twsell-cfg-row"><label>🧱 Argila:</label>
              <input id="twsell-min-stone" type="number" value="\${CONFIG.minManter.stone}" min="0" max="999999"></div>
            <div class="twsell-cfg-row"><label>⚙️ Ferro:</label>
              <input id="twsell-min-iron"  type="number" value="\${CONFIG.minManter.iron}"  min="0" max="999999"></div>
            <div class="twsell-cfg-row"><label>Receber preferência:</label>
              <select id="twsell-receber">
                <option value="iron"  selected>⚙️ Ferro (padrão)</option>
                <option value="stone">🧱 Argila</option>
                <option value="wood">🪵 Madeira</option>
              </select></div>
            <hr class="twsell-sep">
            <div style="margin:4px 0">
              <button class="twsell-btn twsell-btn-g" id="twsell-analisar">📊 Analisar Recursos</button>
              <button class="twsell-btn" id="twsell-ir-mercado">🏪 Ir ao Mercado</button>
              <button class="twsell-btn twsell-btn-r" id="twsell-stop" style="display:none">⛔ Parar</button>
            </div>
            <div id="twsell-out"></div>
          </div>\`;
        document.body.appendChild(this.panel);
        document.getElementById('twsell-x').onclick = () => { stopScript = true; this.panel?.remove(); this.panel = null; };
        document.getElementById('twsell-analisar').onclick = () => App.analisar();
        document.getElementById('twsell-ir-mercado').onclick = () => navegarParaMercado(game_data.village.id);
        document.getElementById('twsell-stop').onclick = () => {
          stopScript = true; log('Script parado pelo usuário.');
          document.getElementById('twsell-stop').style.display   = 'none';
          document.getElementById('twsell-analisar').style.display = 'inline-block';
        };
        this._drag(this.panel, document.getElementById('twsell-head'));
      },
      _drag(el, handle) {
        let sX, sY, oT, oL;
        handle.onmousedown = e => {
          if (e.target.tagName === 'BUTTON') return;
          e.preventDefault(); sX = e.clientX; sY = e.clientY; oT = el.offsetTop; oL = el.offsetLeft;
          document.onmouseup = () => { document.onmouseup = document.onmousemove = null; };
          document.onmousemove = e => { el.style.top = \`\${oT + e.clientY - sY}px\`; el.style.left = \`\${oL + e.clientX - sX}px\`; };
        };
      },
      setBar(txt) { const b = document.getElementById('twsell-bar'); if (b) b.textContent = txt; },
      renderAnalise(resultado) {
        const { analise, armazem } = resultado;
        const aVender = analise.filter(a => a.recomendacao === 'VENDER');
        this.setBar(aVender.length > 0
          ? \`\${aVender.length} recurso(s) para vender · Armazém: \${armazem.toLocaleString()}\`
          : \`Nenhum excedente crítico · Armazém: \${armazem.toLocaleString()}\`);

        let h = '<div class="twsell-h4">📊 Análise Estratégica</div>';
        analise.forEach(item => {
          const cardClass = item.recomendacao === 'VENDER' ? 'twsell-card-vender'
            : item.recomendacao === 'AGUARDAR' ? 'twsell-card-aguardar' : 'twsell-card-manter';
          const [tagClass, tagLabel] = item.recomendacao === 'VENDER'
            ? ['twsell-tag-v', '✅ VENDER']
            : item.recomendacao === 'AGUARDAR'
            ? ['twsell-tag-a', '⏳ AGUARDAR']
            : ['twsell-tag-m', '🔒 MANTER'];
          h += \`<div class="twsell-card \${cardClass}">
            <div class="twsell-row"><strong>\${item.info.emoji} \${item.info.nome}</strong>
              <span class="twsell-tag \${tagClass}">\${tagLabel}</span></div>
            <div class="twsell-row"><span class="twsell-label">Atual</span>
              <span class="twsell-val">\${item.qtd.toLocaleString()} (\${Math.round(item.pct * 100)}%)</span></div>
            <div class="twsell-row"><span class="twsell-label">Mínimo a manter</span>
              <span class="twsell-val">\${item.minManter.toLocaleString()}</span></div>\`;
          if (item.recomendacao === 'VENDER') {
            h += \`<div class="twsell-row"><span class="twsell-label">A vender</span>
              <span class="twsell-val">\${item.aVender.toLocaleString()} \${item.info.nome}</span></div>
              <div class="twsell-row"><span class="twsell-label">A receber (ratio \${item.ratio})</span>
              <span class="twsell-val">\${item.aReceberQtd.toLocaleString()} \${RECURSOS[item.receberTipo]?.nome}</span></div>\`;
          }
          h += \`<div style="font-size:10px;color:#888;margin-top:3px">\${item.justificativa}</div></div>\`;
        });

        if (aVender.length > 0) {
          h += \`<hr class="twsell-sep"><button class="twsell-btn twsell-btn-g" id="twsell-executar">
            🚀 Executar Vendas (\${aVender.length} oferta\${aVender.length > 1 ? 's' : ''})</button>\`;
        } else {
          h += \`<div style="text-align:center;color:#27ae60;padding:12px;font-size:12px;font-weight:bold">✅ Nenhum recurso a vender agora.</div>\`;
        }

        document.getElementById('twsell-out').innerHTML = h;
        document.getElementById('twsell-executar')?.addEventListener('click', () => App.executar(aVender));
      }
    };

    const App = {
      lerConfig() {
        const armazem = parseInt(document.getElementById('twsell-armazem')?.value);
        if (!isNaN(armazem)) CONFIG.armazem = armazem;
        const thrW = parseInt(document.getElementById('twsell-thr-wood')?.value);
        const thrS = parseInt(document.getElementById('twsell-thr-stone')?.value);
        const thrI = parseInt(document.getElementById('twsell-thr-iron')?.value);
        if (!isNaN(thrW) && thrW >= 50 && thrW <= 99) CONFIG.thresholdVenda.wood  = thrW / 100;
        if (!isNaN(thrS) && thrS >= 50 && thrS <= 99) CONFIG.thresholdVenda.stone = thrS / 100;
        if (!isNaN(thrI) && thrI >= 50 && thrI <= 99) CONFIG.thresholdVenda.iron  = thrI / 100;
        // NEW v1.1: read minimum retention fields
        const minW = parseInt(document.getElementById('twsell-min-wood')?.value);
        const minS = parseInt(document.getElementById('twsell-min-stone')?.value);
        const minI = parseInt(document.getElementById('twsell-min-iron')?.value);
        if (!isNaN(minW) && minW >= 0) CONFIG.minManter.wood  = minW;
        if (!isNaN(minS) && minS >= 0) CONFIG.minManter.stone = minS;
        if (!isNaN(minI) && minI >= 0) CONFIG.minManter.iron  = minI;
        const receber = document.getElementById('twsell-receber')?.value;
        if (receber) CONFIG.receberPreferencia = [receber, ...Object.keys(RECURSOS).filter(r => r !== receber)];
      },
      analisar() {
        this.lerConfig();
        try {
          const resultado = analisarRecursos();
          log('Análise: ' + resultado.analise.map(i => \`\${i.info.nome}: \${Math.round(i.pct * 100)}%\`).join(', '));
          UI.renderAnalise(resultado);
        } catch (e) {
          console.error('[TW-Sell] Erro:', e);
          document.getElementById('twsell-out').innerHTML = \`<div style="color:#c0392b;padding:10px;background:#f8d7da;border-radius:4px;border-left:3px solid #dc3545">❌ Erro: \${escapeHtml(e.message)}</div>\`;
        }
      },
      async executar(itens) {
        if (!itens?.length) return;
        stopScript = false;
        const btnStop   = document.getElementById('twsell-stop');
        const btnAnalis = document.getElementById('twsell-analisar');
        const btnExec   = document.getElementById('twsell-executar');
        if (btnExec)   btnExec.style.display   = 'none';
        if (btnStop)   btnStop.style.display   = 'inline-block';
        if (btnAnalis) btnAnalis.style.display = 'none';

        const params = new URLSearchParams(window.location.search);
        if (params.get('screen') !== 'market') {
          const ir = confirm('[TW-Sell] Para executar as vendas você precisa estar no Mercado Casual. Redirecionar agora?');
          if (ir) {
            sessionStorage.setItem('twsell_pendente', JSON.stringify(itens));
            await navegarParaMercado(game_data.village.id);
          }
          return;
        }

        let sucesso = 0;
        for (const item of itens) {
          if (stopScript) break;
          UI.setBar(\`Postando: \${RECURSOS[item.res].emoji} \${item.info.nome}…\`);
          const ok = await postarOferta(item);
          if (ok) sucesso++;
          if (!stopScript && itens.indexOf(item) < itens.length - 1) await delay(2000, 4000);
        }
        if (btnStop)   btnStop.style.display   = 'none';
        if (btnAnalis) btnAnalis.style.display = 'inline-block';
        UI.setBar(stopScript ? \`Parado — \${sucesso} oferta(s) postada(s)\` : \`✅ Concluído — \${sucesso}/\${itens.length} oferta(s) postada(s)\`);
        log(\`Execução finalizada: \${sucesso}/\${itens.length} ofertas.\`);
        stopScript = false;
      }
    };

    // Resume after redirect — NEW v1.1: re-analyze before executing to use fresh resource values
    const params = new URLSearchParams(window.location.search);
    if (params.get('screen') === 'market') {
      const pendente = sessionStorage.getItem('twsell_pendente');
      if (pendente) {
        sessionStorage.removeItem('twsell_pendente');
        try {
          const itensSalvos = JSON.parse(pendente);
          if (itensSalvos?.length) {
            log('Retomando após redirect…');
            setTimeout(() => {
              UI.build();
              // Re-analyze with fresh game_data before executing
              App.lerConfig();
              const resultado = analisarRecursos();
              const aVenderAtual = resultado.analise.filter(a => a.recomendacao === 'VENDER');
              App.executar(aVenderAtual);
            }, 1500);
          }
        } catch (_) {}
      }
    }

    const btn = document.createElement('a');
    btn.title = 'Mercado Casual — Auto-Venda v1.1'; btn.innerHTML = '🏪';
    btn.style.cssText = 'cursor:pointer;margin:0 6px;font-size:17px;text-decoration:none;opacity:.85;';
    btn.onmouseenter = () => { btn.style.opacity = '1'; };
    btn.onmouseleave = () => { btn.style.opacity = '.85'; };
    btn.onclick = () => {
      if (UI.panel && document.getElementById('twsell-panel')) { stopScript = true; UI.panel.remove(); UI.panel = null; }
      else UI.build();
    };
    const anchor = document.querySelector('#menu_row2 td:last-child') || document.querySelector('#navbar');
    if (anchor) anchor.appendChild(btn);
  }
})();`,
  },
  {
    id: "moral-tm",
    icon: "⚔️",
    label: "Calculadora de Moral",
    badge: "Tampermonkey",
    badgeColor: "#c8a84b",
    desc: "Calcula o moral do defensor e a força efetiva das tropas atacantes. v1.1: exibe faixa de sorte (±25%) mostrando melhor e pior cenário, adiciona bônus de fé (penalidade sem Igreja) e toggle de bônus noturno.",
    type: "tampermonkey",
    changes: [
      "Novo: faixa de sorte (±25%) — exibe força mínima e máxima com fator Lucky",
      "Novo: toggle de bônus noturno (em servidores com regra noturna, moral é 100%)",
      "Novo: alerta visual quando moral é muito baixo (< 50%) — ataque muito favorável",
      "Melhoria: preenche pontos do atacante automaticamente de game_data",
    ],
    code: `// ==UserScript==
// @name        TW — Calculadora de Moral v1.1
// @namespace   tw-moral-calc
// @version     1.1.0
// @description Calcula moral do defensor e força efetiva com faixa de sorte e bônus noturno
// @match       https://*.tribalwars.com.br/game.php*
// @match       https://*.tribalwars.net/game.php*
// @grant       none
// @run-at      document-end
// ==/UserScript==
(function () {
  'use strict';
  if (typeof game_data === 'undefined') return;

  function calcMoral(ptsAtacante, ptsDefensor, bonusNoturno) {
    if (bonusNoturno) return 100;
    if (ptsAtacante <= 0) return 100;
    const raw = ((3 * ptsDefensor) / ptsAtacante + 1) / 4 * 100;
    return Math.min(100, Math.max(30, Math.round(raw * 10) / 10));
  }

  function forcaEfetiva(forca, moral, comIgreja) {
    return Math.round(forca * (moral / 100) * (comIgreja ? 1 : 0.5));
  }

  const style = document.createElement('style');
  style.textContent = \`
    #twm-box{background:linear-gradient(160deg,#f5e6c0,#e8d39a);border:2px solid #8b5e0e;
      border-radius:6px;padding:12px;margin:10px 0;font:11px Verdana,sans-serif;color:#2d1e08;}
    #twm-box h3{margin:0 0 10px;font-size:13px;color:#8b5e0e;border-bottom:1px solid #8b5e0e55;padding-bottom:6px;}
    .twm-row{display:flex;gap:10px;margin-bottom:8px;align-items:center;}
    .twm-row label{width:160px;color:#5a3e10;}
    .twm-row input,.twm-row select{flex:1;border:1px solid #8b5e0e;border-radius:3px;padding:4px 6px;background:#fffbf0;color:#2d1e08;}
    .twm-row input[type="checkbox"]{flex:none;width:14px;height:14px;}
    .twm-result{background:#fffbf0;border:1px solid #8b5e0e55;border-radius:4px;padding:10px;margin-top:10px;}
    .twm-val{font-size:18px;font-weight:bold;color:#8b5e0e;}
    .twm-sub{font-size:10px;color:#888;margin-top:2px;}
    .twm-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px;}
    .twm-card{background:#f5e6c055;border:1px solid #8b5e0e44;border-radius:4px;padding:8px;text-align:center;}
    .twm-btn{background:#8b5e0e;color:#f5e6c0;border:none;border-radius:3px;padding:6px 14px;
      cursor:pointer;font-size:11px;margin-top:6px;width:100%;}
    .twm-btn:hover{background:#b07a1c;}
    .twm-warn{color:#c0392b;font-weight:bold;}.twm-ok{color:#27ae60;font-weight:bold;}.twm-great{color:#8e44ad;font-weight:bold;}
    .twm-lucky{background:#f5e6c055;border:1px solid #8b5e0e44;border-radius:4px;padding:8px;margin-top:8px;}
    .twm-lucky-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:6px;}
    .twm-lucky-card{text-align:center;padding:4px;}
  \`;
  document.head.appendChild(style);

  function buildPanel() {
    const box = document.createElement('div'); box.id = 'twm-box';
    box.innerHTML = \`
      <h3>⚔️ Calculadora de Moral & Força Efetiva v1.1</h3>
      <div class="twm-row"><label>Pontos do Atacante</label>
        <input id="twm-atk" type="number" value="\${game_data.player.points || 1000}"></div>
      <div class="twm-row"><label>Pontos do Defensor</label>
        <input id="twm-def" type="number" value="1000"></div>
      <div class="twm-row"><label>Força bruta do ataque</label>
        <input id="twm-forca" type="number" value="10000"></div>
      <div class="twm-row"><label>Alvo tem Igreja?</label>
        <select id="twm-ig" style="flex:1;border:1px solid #8b5e0e;border-radius:3px;padding:4px 6px;background:#fffbf0;">
          <option value="1">✅ Sim</option><option value="0">❌ Não (-50% força)</option>
        </select></div>
      <div class="twm-row"><label>Bônus noturno ativo?</label>
        <input id="twm-noturno" type="checkbox"> <span style="font-size:10px;color:#888">(moral = 100% à noite)</span></div>
      <button class="twm-btn" id="twm-calc">🔢 Calcular</button>
      <div id="twm-result"></div>\`;
    return box;
  }

  function calcular() {
    const atkPts     = parseFloat(document.getElementById('twm-atk').value)   || 1;
    const defPts     = parseFloat(document.getElementById('twm-def').value)    || 1;
    const forca      = parseFloat(document.getElementById('twm-forca').value)  || 0;
    const temIg      = document.getElementById('twm-ig').value === '1';
    const bonusNot   = document.getElementById('twm-noturno').checked;

    const moral      = calcMoral(atkPts, defPts, bonusNot);
    const efetiva    = forcaEfetiva(forca, moral, temIg);
    const pct        = forca > 0 ? Math.round(efetiva / forca * 100) : 0;

    // NEW v1.1: luck range ±25%
    const comSorte   = Math.round(efetiva * 1.25);
    const semSorte   = Math.round(efetiva * 0.75);
    const pctSorte   = forca > 0 ? Math.round(comSorte / forca * 100) : 0;
    const pctAzar    = forca > 0 ? Math.round(semSorte / forca * 100) : 0;

    const classe = moral < 50 ? 'twm-great' : moral < 70 ? 'twm-ok' : moral >= 85 ? 'twm-warn' : '';
    const moralLabel = moral < 50 ? '⚡ Muito favorável!' : moral < 70 ? '✅ Favorável' : moral >= 85 ? '⚠️ Alto' : '';

    document.getElementById('twm-result').innerHTML = \`
      <div class="twm-result">
        \${bonusNot ? '<div style="background:#dce8f8;border-left:3px solid #2980b9;padding:5px;margin-bottom:8px;font-size:10px;">🌙 Bônus noturno: moral fixado em 100%</div>' : ''}
        <div class="twm-grid">
          <div class="twm-card"><div>Moral</div>
            <div class="twm-val \${classe}">\${moral}%</div>
            <div class="twm-sub">\${moralLabel}</div>
            <div class="twm-sub">mín: 30% | máx: 100%</div></div>
          <div class="twm-card"><div>Força Efetiva</div>
            <div class="twm-val">\${efetiva.toLocaleString()}</div>
            <div class="twm-sub">= \${pct}% da força bruta</div></div>
        </div>
        <div class="twm-lucky">
          <div style="font-size:10px;font-weight:bold;color:#5a3e10;">⚡ Fator Lucky (±25%)</div>
          <div class="twm-lucky-grid">
            <div class="twm-lucky-card" style="border-left:3px solid #27ae60;background:#d4edda22;">
              <div style="color:#27ae60;font-size:14px;font-weight:bold">▲ \${comSorte.toLocaleString()}</div>
              <div style="font-size:9px;color:#888">Sorte máx. (+25%) = \${pctSorte}%</div>
            </div>
            <div class="twm-lucky-card" style="border-left:3px solid #c0392b;background:#f8d7da22;">
              <div style="color:#c0392b;font-size:14px;font-weight:bold">▼ \${semSorte.toLocaleString()}</div>
              <div style="font-size:9px;color:#888">Azar máx. (-25%) = \${pctAzar}%</div>
            </div>
          </div>
        </div>
        \${!temIg ? '<div style="color:#c0392b;font-size:10px;margin-top:6px;">⚠️ Penalidade de fé: força ÷2 pois alvo sem Igreja.</div>' : ''}
        <div style="margin-top:4px;font-size:10px;color:#888">ℹ️ Lucky bônus e noturno não se acumulam com moral.</div>
      </div>\`;
  }

  function inject() {
    const target = [
      document.querySelector('#place_confirm_units'),
      document.querySelector('.vis.unit_overview'),
      document.querySelector('table.vis:first-of-type'),
      document.querySelector('#content_value')
    ].find(Boolean);
    if (!target) return;
    const panel = buildPanel();
    target.parentNode.insertBefore(panel, target);
    document.getElementById('twm-calc').addEventListener('click', calcular);
  }

  inject();
})();`,
  },
  {
    id: "relatorio-bm",
    icon: "📋",
    label: "Relatório de Aldeias",
    badge: "Barra de Endereços",
    badgeColor: "#5a8a5a",
    desc: "Gera relatório completo de todas as suas aldeias em formato de tabela HTML. v1.1: cabeçalhos de coluna clicáveis para ordenação, botão de download CSV e estatísticas ampliadas (mín/máx/média de pontos).",
    type: "bookmarklet",
    changes: [
      "Novo: cabeçalhos de coluna clicáveis para ordenar por nome, coordenadas ou pontos",
      "Novo: botão 'Baixar CSV' para exportar lista de aldeias como planilha",
      "Novo: estatísticas ampliadas — mínimo, máximo e média de pontos",
      "Melhoria: design responsivo com scroll suave na tabela",
    ],
    code: `javascript:(function(){
  if(typeof game_data==='undefined'){alert('Abra o Tribal Wars antes de usar!');return;}
  const SERVER=\`https://\${location.host}\`,PID=game_data.player.id,PNAME=game_data.player.name;
  fetch(SERVER+'/interface.php?func=get_villages&player_id='+PID)
    .then(r=>r.json())
    .then(data=>{
      let v=(Array.isArray(data)?data:Object.values(data||{})).map(a=>({...a,x:Number(a.x),y:Number(a.y),points:Number(a.points)||0}));
      if(!v.length){alert('Nenhuma aldeia encontrada.');return;}
      v.sort((a,b)=>b.points-a.points);
      const totalPts=v.reduce((s,a)=>s+a.points,0);
      const minPts=Math.min(...v.map(a=>a.points));
      const maxPts=Math.max(...v.map(a=>a.points));
      const avgPts=Math.round(totalPts/v.length);
      // CSV data for download
      const csvRows=['#,Nome,X,Y,Pontos',...v.map((a,i)=>\`\${i+1},"\${a.name.replace(/"/g,'""')}",\${a.x},\${a.y},\${a.points}\`)];
      const csvUri='data:text/csv;charset=utf-8,'+encodeURIComponent(csvRows.join('\\n'));
      const rows=v.map((a,i)=>\`<tr>
        <td>\${i+1}</td>
        <td><a href="\${SERVER}/game.php?village=\${a.id}&screen=main" target="_blank">\${a.name}</a></td>
        <td style="text-align:center"><a href="\${SERVER}/game.php?screen=map&x=\${a.x}&y=\${a.y}" target="_blank">\${a.x}|\${a.y}</a></td>
        <td style="text-align:right">\${a.points.toLocaleString()}</td>
        <td style="text-align:center"><a href="\${SERVER}/game.php?village=\${a.id}&screen=overview" target="_blank">Ver</a></td>
      </tr>\`).join('');
      const html=\`<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Relatório — \${PNAME}</title>
      <style>
        *{box-sizing:border-box;}
        body{font:13px Verdana,sans-serif;background:#2c1e0a;color:#f5e6c0;margin:0;padding:20px;}
        h2{color:#f0c060;border-bottom:2px solid #8b5e0e;padding-bottom:8px;}
        .summary{display:flex;gap:16px;margin:10px 0 20px;flex-wrap:wrap;}
        .card{background:#3e2a0e;border:1px solid #8b5e0e;border-radius:6px;padding:12px 18px;min-width:110px;}
        .card .val{font-size:20px;font-weight:bold;color:#f0c060;}.card .lbl{font-size:10px;color:#a07840;}
        .actions{margin-bottom:16px;}
        .actions a{display:inline-block;background:#3a6a3a;color:#90e890;border:1px solid #4a8a4a;border-radius:4px;padding:7px 14px;text-decoration:none;font-size:12px;margin-right:8px;}
        .actions a:hover{background:#4a8a4a;}
        table{width:100%;border-collapse:collapse;background:#3e2a0e;border:1px solid #8b5e0e;border-radius:6px;overflow:hidden;}
        thead tr{background:#8b5e0e;color:#f5e6c0;}
        thead th{padding:8px 10px;text-align:left;cursor:pointer;user-select:none;white-space:nowrap;}
        thead th:hover{background:#a07030;}
        thead th.sorted-asc::after{content:' ▲';}
        thead th.sorted-desc::after{content:' ▼';}
        tbody tr{border-bottom:1px solid #5a3e1e;}
        tbody tr:hover{background:#4e3a1e;}
        tbody td{padding:6px 10px;}
        a{color:#f0c060;}
      </style></head><body>
      <h2>🏰 Relatório de Aldeias — \${PNAME}</h2>
      <div class="summary">
        <div class="card"><div class="val">\${v.length}</div><div class="lbl">Aldeias</div></div>
        <div class="card"><div class="val">\${totalPts.toLocaleString()}</div><div class="lbl">Pontos Totais</div></div>
        <div class="card"><div class="val">\${avgPts.toLocaleString()}</div><div class="lbl">Média / Aldeia</div></div>
        <div class="card"><div class="val">\${maxPts.toLocaleString()}</div><div class="lbl">Maior Aldeia</div></div>
        <div class="card"><div class="val">\${minPts.toLocaleString()}</div><div class="lbl">Menor Aldeia</div></div>
      </div>
      <div class="actions">
        <a href="\${csvUri}" download="aldeias_\${PNAME.replace(/[^a-z0-9]/gi,'_')}.csv">⬇ Baixar CSV</a>
      </div>
      <table id="tb"><thead><tr>
        <th data-col="idx">#</th>
        <th data-col="name">Nome</th>
        <th data-col="coord" style="text-align:center">Coord.</th>
        <th data-col="points" style="text-align:right">Pontos</th>
        <th>Ação</th>
      </tr></thead><tbody>\${rows}</tbody></table>
      <p style="color:#888;font-size:10px;margin-top:16px">Gerado em: \${new Date().toLocaleString('pt-BR')}</p>
      <script>
        const tb=document.getElementById('tb');
        const origRows=[...tb.querySelectorAll('tbody tr')];
        let sortCol=null,sortDir=1;
        tb.querySelectorAll('thead th[data-col]').forEach(th=>{
          th.addEventListener('click',()=>{
            const col=th.dataset.col;
            if(sortCol===col)sortDir*=-1; else{sortCol=col;sortDir=1;}
            tb.querySelectorAll('thead th').forEach(t=>t.classList.remove('sorted-asc','sorted-desc'));
            th.classList.add(sortDir===1?'sorted-asc':'sorted-desc');
            const sorted=[...origRows].sort((a,b)=>{
              const getVal=r=>{const cells=[...r.querySelectorAll('td')];
                if(col==='idx')return parseInt(cells[0].textContent)||0;
                if(col==='name')return cells[1].textContent.trim().toLowerCase();
                if(col==='coord'){const[x,y]=cells[2].textContent.split('|').map(Number);return x*1000+y;}
                if(col==='points')return parseInt(cells[3].textContent.replace(/[^0-9]/g,''))||0;
                return 0;};
              const va=getVal(a),vb=getVal(b);
              return(va<vb?-1:va>vb?1:0)*sortDir;
            });
            const tbody=tb.querySelector('tbody');
            sorted.forEach(r=>tbody.appendChild(r));
          });
        });
      <\/script>
      </body></html>\`;
      const blob=new Blob([html],{type:'text/html'});window.open(URL.createObjectURL(blob),'_blank');
    }).catch(e=>alert('Erro: '+e.message));
})();`,
  },
  {
    id: "tropas-tm",
    icon: "⚔️",
    label: "Monitor de Tropas",
    badge: "Tampermonkey",
    badgeColor: "#c8a84b",
    desc: "Exibe resumo das tropas em casa, em movimento e no total. v1.1: lê unidades de game_data para exibição instantânea, adiciona contador regressivo para o próximo refresh e mostra estimativa de poder ofensivo total.",
    type: "tampermonkey",
    changes: [
      "Novo: leitura instantânea de game_data.village antes do fetch — sem delay visual inicial",
      "Novo: contador regressivo para o próximo refresh automático (60 segundos)",
      "Novo: estimativa de poder ofensivo total (ataque × quantidade por unidade)",
      "Melhoria: tratamento de erro melhorado com opção de retry manual",
    ],
    code: `// ==UserScript==
// @name        TW — Monitor de Tropas v1.1
// @namespace   tw-troop-monitor
// @version     1.1.0
// @description Resumo de tropas em casa com dados instantâneos, countdown e poder ofensivo
// @match       https://*.tribalwars.com.br/game.php*
// @match       https://*.tribalwars.net/game.php*
// @grant       none
// @run-at      document-end
// ==/UserScript==
(function () {
  'use strict';
  if (typeof game_data === 'undefined') return;

  const SERVER = \`https://\${location.host}\`;
  const VID    = game_data.village.id;
  const TROPAS = ['spear','sword','axe','archer','spy','light','marcher','heavy','ram','catapult','knight','snob'];
  const NOMES  = {
    spear:'Lanceiro', sword:'Espadachim', axe:'Machado', archer:'Arqueiro',
    spy:'Espião', light:'Cav. Leve', marcher:'Arq. Montada',
    heavy:'Cav. Pesada', ram:'Aríete', catapult:'Catapulta',
    knight:'Paladino', snob:'Nobre'
  };
  // Attack values per unit (approximate, classic world)
  const ATAQUE = {
    spear:10,sword:25,axe:40,archer:15,spy:0,light:130,marcher:150,
    heavy:150,ram:2,catapult:100,knight:150,snob:30
  };

  const style = document.createElement('style');
  style.textContent = \`
    #twt-panel{position:fixed;bottom:20px;left:12px;width:270px;
      background:linear-gradient(160deg,#f5e6c0,#e8d39a);border:2px solid #8b5e0e;
      border-radius:6px;box-shadow:4px 4px 14px rgba(0,0,0,.6);
      z-index:99998;font:11px Verdana,sans-serif;color:#2d1e08;overflow:hidden;}
    #twt-head{background:#8b5e0e;color:#f5e6c0;padding:7px 12px;font-weight:bold;
      display:flex;justify-content:space-between;align-items:center;cursor:pointer;user-select:none;}
    #twt-body{padding:8px;max-height:340px;overflow-y:auto;}
    .twt-row{display:flex;justify-content:space-between;padding:3px 0;border-bottom:1px solid #8b5e0e22;}
    .twt-row:last-child{border:none;}.twt-zero{color:#bbb;}.twt-val{font-weight:bold;color:#8b5e0e;}
    .twt-total{font-weight:bold;border-top:2px solid #8b5e0e;margin-top:2px;padding-top:4px;}
    .twt-power{background:#8b5e0e11;border-radius:3px;padding:4px 6px;margin-top:4px;font-size:10px;}
    .twt-tick{font-size:9px;color:#999;text-align:right;padding-top:4px;}
    #twt-refresh{background:#8b5e0e;color:#f5e6c0;border:none;border-radius:3px;
      padding:4px 8px;cursor:pointer;font-size:10px;width:100%;margin-top:6px;}
    #twt-refresh:hover{background:#b07a1c;}
    .twt-instant{font-size:9px;color:#27ae60;font-style:italic;}
  \`;
  document.head.appendChild(style);

  const panel = document.createElement('div'); panel.id = 'twt-panel';
  panel.innerHTML = \`<div id="twt-head">⚔️ Tropas em Casa <span id="twt-toggle">▲</span></div>
    <div id="twt-body"><div style="text-align:center;padding:12px;color:#8b5e0e">⏳ Carregando…</div></div>\`;
  document.body.appendChild(panel);

  let collapsed = false;
  document.getElementById('twt-head').onclick = () => {
    collapsed = !collapsed;
    document.getElementById('twt-body').style.display = collapsed ? 'none' : 'block';
    document.getElementById('twt-toggle').textContent = collapsed ? '▼' : '▲';
  };

  let countdownInterval = null;
  function startCountdown() {
    let sec = 60;
    clearInterval(countdownInterval);
    countdownInterval = setInterval(() => {
      sec--;
      const el = document.getElementById('twt-countdown');
      if (el) el.textContent = \`Próximo refresh em \${sec}s\`;
      if (sec <= 0) clearInterval(countdownInterval);
    }, 1000);
  }

  function renderTropas(tropas, isInstant) {
    const total     = Object.values(tropas).reduce((s, v) => s + v, 0);
    const poderAtk  = Object.entries(tropas).reduce((s, [t, v]) => s + (ATAQUE[t] || 0) * v, 0);
    let rowsHtml    = '';
    TROPAS.forEach(t => {
      const v = tropas[t];
      rowsHtml += \`<div class="twt-row \${v === 0 ? 'twt-zero' : ''}">
        <span>\${NOMES[t]}</span>
        <span class="twt-val">\${v.toLocaleString()}</span>
      </div>\`;
    });
    document.getElementById('twt-body').innerHTML = \`
      \${isInstant ? '<div class="twt-instant">⚡ Dados locais — atualizando via rede…</div>' : ''}
      \${rowsHtml}
      <div class="twt-row twt-total"><span>Total</span><span class="twt-val">\${total.toLocaleString()}</span></div>
      <div class="twt-power">⚔️ Poder ofensivo estimado: <strong>\${poderAtk.toLocaleString()}</strong></div>
      <div class="twt-tick">
        Atualizado: \${new Date().toLocaleTimeString('pt-BR')}
        <span id="twt-countdown"></span>
      </div>
      <button id="twt-refresh">🔄 Atualizar</button>\`;
    document.getElementById('twt-refresh').onclick = loadTropas;
  }

  async function loadTropas() {
    // NEW v1.1: try game_data.village for instant display (no network needed)
    if (game_data.village) {
      const snapshot = {};
      let temDados = false;
      TROPAS.forEach(t => {
        const raw = game_data.village[\`unit_\${t}\`] ?? game_data.village[\`units_\${t}\`];
        if (raw !== undefined) { snapshot[t] = parseInt(raw) || 0; temDados = true; }
        else snapshot[t] = 0;
      });
      if (temDados) renderTropas(snapshot, true);
    }

    // Then fetch fresh data from server
    try {
      const res  = await fetch(\`\${SERVER}/game.php?village=\${VID}&screen=overview\`);
      const html = await res.text();
      const doc  = new DOMParser().parseFromString(html, 'text/html');
      const tropas = {};
      TROPAS.forEach(t => {
        const cell = doc.getElementById(\`icon_\${t}\`) || doc.querySelector(\`[data-unit="\${t}"]\`);
        if (cell) {
          const val = cell.closest('td')?.nextElementSibling?.textContent?.trim() || cell.textContent;
          tropas[t] = parseInt(val?.replace(/[^\\d]/g, '')) || 0;
        } else {
          // fallback to game_data
          const raw = game_data.village[\`unit_\${t}\`];
          tropas[t] = raw !== undefined ? (parseInt(raw) || 0) : 0;
        }
      });
      renderTropas(tropas, false);
      startCountdown();
    } catch (e) {
      document.getElementById('twt-body').innerHTML =
        \`<div style="color:red;padding:8px">❌ Erro: \${e.message}</div>
         <button id="twt-refresh">🔄 Tentar novamente</button>\`;
      document.getElementById('twt-refresh').onclick = loadTropas;
    }
  }

  loadTropas();
  setInterval(loadTropas, 60_000);
})();`,
  },
];

// ─── COMPONENT ─────────────────────────────────────────────────────────────────

interface Script {
  id: string;
  icon: string;
  label: string;
  badge: string;
  badgeColor: string;
  desc: string;
  type: string;
  changes: string[];
  code: string;
}

export default function TWScripts() {
  const [active, setActive] = useState(0);
  const [copied, setCopied] = useState(false);
  const [bookmarkReady, setBookmarkReady] = useState(false);

  const script: Script = SCRIPTS[active];

  const handleCopy = useCallback(() => {
    navigator.clipboard.writeText(script.code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }, [script]);

  const handleBookmarklet = useCallback(() => {
    setBookmarkReady(true);
    setTimeout(() => setBookmarkReady(false), 4000);
  }, []);

  const isBookmarklet = script.type === "bookmarklet";
  const bookmarkletHref = isBookmarklet
    ? script.code.replace(/\s*\/\*[\s\S]*?\*\/\s*/g, " ").replace(/\s+/g, " ").trim()
    : "#";

  return (
    <div style={{
      minHeight: "100vh",
      background: "#1a0e04",
      fontFamily: "'Georgia', 'Times New Roman', serif",
      color: "#f5e6c0",
    }}>
      {/* Header */}
      <div style={{
        background: "linear-gradient(180deg, #3e1e04 0%, #1a0e04 100%)",
        borderBottom: "3px solid #8b5e0e",
        padding: "20px 28px",
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <span style={{ fontSize: 36 }}>🏰</span>
          <div>
            <h1 style={{
              margin: 0, fontSize: 22, color: "#f0c060",
              letterSpacing: 2, textTransform: "uppercase",
              textShadow: "0 2px 8px rgba(0,0,0,.8)",
            }}>
              Tribal Wars — Script Vault
            </h1>
            <p style={{ margin: "4px 0 0", fontSize: 11, color: "#a07840" }}>
              Scripts JavaScript para Tampermonkey &amp; Barra de Endereços · REST IN PEACE [RIP]
            </p>
          </div>
        </div>
        <div style={{ display: "flex", gap: 16, marginTop: 14, flexWrap: "wrap" }}>
          {[
            { color: "#c8a84b", label: "Tampermonkey (.js)" },
            { color: "#5a8a5a", label: "Bookmarklet (barra de endereços)" },
          ].map(({ color, label }) => (
            <div key={label} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: "#c8a490" }}>
              <span style={{ width: 10, height: 10, borderRadius: 2, background: color, display: "inline-block" }} />
              {label}
            </div>
          ))}
        </div>
      </div>

      <div style={{ display: "flex", minHeight: "calc(100vh - 120px)" }}>
        {/* Sidebar */}
        <div style={{ width: 220, background: "#2c1a08", borderRight: "2px solid #4a2e0a", padding: "16px 0", flexShrink: 0 }}>
          {SCRIPTS.map((s, i) => (
            <button
              key={s.id}
              onClick={() => { setActive(i); setCopied(false); setBookmarkReady(false); }}
              style={{
                width: "100%", background: active === i ? "#5a3010" : "none",
                border: "none", borderLeft: `3px solid ${active === i ? s.badgeColor : "transparent"}`,
                color: active === i ? "#f0c060" : "#c8a870",
                padding: "10px 16px", textAlign: "left",
                cursor: "pointer", fontSize: 12,
                display: "flex", flexDirection: "column", gap: 3,
                transition: "all .15s",
              }}
            >
              <span style={{ fontSize: 15 }}>{s.icon} {s.label}</span>
              <span style={{ fontSize: 10, color: active === i ? s.badgeColor : "#7a5a30", fontFamily: "Verdana, sans-serif" }}>
                {s.badge}
              </span>
            </button>
          ))}
        </div>

        {/* Main */}
        <div style={{ flex: 1, padding: "20px 24px", overflow: "hidden" }}>
          <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 14, gap: 10, flexWrap: "wrap" }}>
            <div style={{ maxWidth: 560 }}>
              <h2 style={{ margin: "0 0 6px", fontSize: 18, color: "#f0c060" }}>
                {script.icon} {script.label}
              </h2>
              <span style={{
                display: "inline-block",
                background: script.badgeColor + "33",
                border: `1px solid ${script.badgeColor}`,
                color: script.badgeColor,
                borderRadius: 3, padding: "2px 8px", fontSize: 10,
                fontFamily: "Verdana, sans-serif", marginBottom: 6,
              }}>
                {script.badge}
              </span>
              <p style={{ margin: "0 0 8px", fontSize: 11, color: "#a07840", lineHeight: 1.5, fontFamily: "Verdana, sans-serif" }}>
                {script.desc}
              </p>
              {script.changes.length > 0 && (
                <div style={{
                  background: "#0a2a0a", border: "1px solid #3a6a3a",
                  borderRadius: 4, padding: "6px 10px", fontSize: 10,
                  color: "#90c890", fontFamily: "Verdana, sans-serif", lineHeight: 1.7,
                }}>
                  <strong style={{ color: "#90e890" }}>✨ Novidades nesta versão:</strong>
                  <ul style={{ margin: "4px 0 0 16px", padding: 0 }}>
                    {script.changes.map((c, i) => <li key={i}>{c}</li>)}
                  </ul>
                </div>
              )}
            </div>

            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              {isBookmarklet && (
                <a
                  href={bookmarkletHref}
                  onClick={handleBookmarklet}
                  style={{
                    background: bookmarkReady ? "#3a7a3a" : "#2c4a2c",
                    color: "#90e890",
                    border: `1px solid ${bookmarkReady ? "#3a7a3a" : "#3a6a3a"}`,
                    borderRadius: 4, padding: "7px 14px", fontSize: 11,
                    fontFamily: "Verdana, sans-serif",
                    textDecoration: "none", cursor: "pointer",
                    transition: "all .2s", whiteSpace: "nowrap",
                  }}
                  title="Arraste este link para a barra de favoritos do browser"
                >
                  {bookmarkReady ? "✅ Arraste para favoritos!" : "🔖 Arrastar como Bookmarklet"}
                </a>
              )}
              <button
                onClick={handleCopy}
                style={{
                  background: copied ? "#3a7a3a" : "#5a3010",
                  color: copied ? "#90e890" : "#f0c060",
                  border: `1px solid ${copied ? "#3a7a3a" : "#8b5e0e"}`,
                  borderRadius: 4, padding: "7px 16px", cursor: "pointer",
                  fontSize: 11, fontFamily: "Verdana, sans-serif",
                  transition: "all .2s", whiteSpace: "nowrap",
                }}
              >
                {copied ? "✅ Copiado!" : "📋 Copiar Código"}
              </button>
            </div>
          </div>

          {/* Install instructions */}
          {!isBookmarklet ? (
            <div style={{
              background: "#2a1a08", border: "1px solid #5a3010",
              borderRadius: 6, padding: "10px 14px", marginBottom: 12,
              fontSize: 11, color: "#c8a870", fontFamily: "Verdana, sans-serif", lineHeight: 1.6,
            }}>
              <strong style={{ color: "#f0c060" }}>📦 Como instalar (Tampermonkey):</strong>
              {" "}1. Instale a extensão Tampermonkey no Chrome/Firefox →{" "}
              2. Clique no ícone → "Criar novo script" →{" "}
              3. Apague o conteúdo existente e cole o código abaixo →{" "}
              4. Ctrl+S para salvar → Abra o Tribal Wars.
            </div>
          ) : (
            <div style={{
              background: "#0a2a0a", border: "1px solid #3a6a3a",
              borderRadius: 6, padding: "10px 14px", marginBottom: 12,
              fontSize: 11, color: "#90c890", fontFamily: "Verdana, sans-serif", lineHeight: 1.6,
            }}>
              <strong style={{ color: "#90e890" }}>🔖 Como usar (Bookmarklet):</strong>
              {" "}Opção A: Clique em "Arrastar como Bookmarklet" e arraste o link para sua barra de favoritos — depois
              clique nele em qualquer página do Tribal Wars.
              {" "}Opção B: Copie o código, crie um novo favorito manualmente e cole no campo URL.
            </div>
          )}

          {/* Code block */}
          <div style={{
            background: "#0d0700", border: "1px solid #4a2e0a",
            borderRadius: 6, overflow: "auto",
            maxHeight: "calc(100vh - 400px)",
          }}>
            <div style={{
              background: "#1e0f04", borderBottom: "1px solid #4a2e0a",
              padding: "6px 14px", display: "flex", alignItems: "center", gap: 8,
            }}>
              {["#ff5f57", "#febc2e", "#28c840"].map(c => (
                <span key={c} style={{ width: 10, height: 10, borderRadius: "50%", background: c, display: "inline-block" }} />
              ))}
              <span style={{ fontSize: 10, color: "#5a4020", marginLeft: 6, fontFamily: "Verdana, sans-serif" }}>
                {isBookmarklet ? "bookmarklet.js" : "tampermonkey_script.js"}
              </span>
            </div>
            <pre style={{
              margin: 0, padding: "16px 20px",
              fontSize: 11.5, lineHeight: 1.65,
              fontFamily: "'Courier New', Courier, monospace",
              color: "#d4b896", overflowX: "auto",
              whiteSpace: "pre",
            }}>
              <code>{script.code}</code>
            </pre>
          </div>

          <div style={{ marginTop: 10, fontSize: 10, color: "#5a4020", fontFamily: "Verdana, sans-serif", lineHeight: 1.5 }}>
            <strong style={{ color: "#8b6030" }}>⚠️ Aviso:</strong>{" "}
            O uso de scripts externos pode violar os Termos de Serviço do Tribal Wars.
            Use com consciência e por sua própria conta e risco.
          </div>
        </div>
      </div>
    </div>
  );
}
