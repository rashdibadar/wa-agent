(function () {
  'use strict';

  var DEFAULT_MESSAGE = 'Hi Crowd! I would like to learn more about your services.';
  var DEFAULT_LABEL = 'Chat with Crowd';
  var CONTAINER_ID = 'crowd-wa-widget-root';

  function sanitizePhone(phone) {
    return String(phone || '').replace(/[^\d]/g, '');
  }

  function buildWhatsAppUrl(phone, message) {
    var digits = sanitizePhone(phone);
    if (!digits) {
      return null;
    }
    var url = 'https://wa.me/' + digits;
    if (message && String(message).trim()) {
      url += '?text=' + encodeURIComponent(String(message).trim());
    }
    return url;
  }

  function injectStyles() {
    if (document.getElementById('crowd-wa-widget-styles')) {
      return;
    }
    var style = document.createElement('style');
    style.id = 'crowd-wa-widget-styles';
    style.textContent = [
      '#' + CONTAINER_ID + ' {',
      '  position: fixed;',
      '  right: 20px;',
      '  bottom: 20px;',
      '  z-index: 99999;',
      '  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;',
      '}',
      '#' + CONTAINER_ID + ' .crowd-wa-btn {',
      '  display: inline-flex;',
      '  align-items: center;',
      '  gap: 10px;',
      '  padding: 12px 18px;',
      '  border-radius: 9999px;',
      '  background-color: #25D366;',
      '  color: #ffffff;',
      '  text-decoration: none;',
      '  font-size: 15px;',
      '  font-weight: 600;',
      '  line-height: 1;',
      '  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.22);',
      '  transition: transform 0.16s ease, box-shadow 0.16s ease, background-color 0.16s ease;',
      '}',
      '#' + CONTAINER_ID + ' .crowd-wa-btn:hover {',
      '  background-color: #1ebe5d;',
      '  transform: translateY(-2px);',
      '  box-shadow: 0 12px 28px rgba(0, 0, 0, 0.28);',
      '}',
      '#' + CONTAINER_ID + ' .crowd-wa-btn:focus-visible {',
      '  outline: 3px solid #128C7E;',
      '  outline-offset: 2px;',
      '}',
      '#' + CONTAINER_ID + ' .crowd-wa-icon {',
      '  width: 22px;',
      '  height: 22px;',
      '  flex-shrink: 0;',
      '}',
    ].join('\n');
    document.head.appendChild(style);
  }

  function createWhatsAppIcon() {
    var svgNS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 32 32');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', 'crowd-wa-icon');

    var path = document.createElementNS(svgNS, 'path');
    path.setAttribute('fill', 'currentColor');
    path.setAttribute(
      'd',
      'M16 3C8.82 3 3 8.82 3 16c0 2.3.6 4.55 1.75 6.53L3 29l6.64-1.73A12.94 12.94 0 0 0 16 29c7.18 0 13-5.82 13-13S23.18 3 16 3zm0 23.6c-2.06 0-4.08-.56-5.84-1.61l-.42-.25-3.94 1.03 1.05-3.84-.27-.44A10.56 10.56 0 0 1 5.4 16c0-5.84 4.76-10.6 10.6-10.6S26.6 10.16 26.6 16 21.84 26.6 16 26.6zm5.82-7.93c-.32-.16-1.88-.93-2.17-1.03-.29-.11-.5-.16-.71.16-.21.32-.82 1.03-1 1.24-.19.21-.37.24-.69.08-.32-.16-1.34-.49-2.55-1.58-.94-.84-1.58-1.88-1.76-2.2-.19-.32-.02-.49.14-.65.14-.14.32-.37.48-.56.16-.19.21-.32.32-.53.11-.21.05-.4-.03-.56-.08-.16-.71-1.72-.98-2.35-.26-.62-.52-.54-.71-.55h-.61c-.21 0-.56.08-.85.4-.29.32-1.11 1.09-1.11 2.65 0 1.56 1.14 3.07 1.3 3.28.16.21 2.24 3.42 5.42 4.8.76.33 1.35.52 1.81.67.76.24 1.45.21 2 .13.61-.09 1.88-.77 2.14-1.51.26-.74.26-1.38.19-1.51-.08-.13-.29-.21-.61-.37z',
    );
    svg.appendChild(path);
    return svg;
  }

  function renderWidget(options) {
    var href = buildWhatsAppUrl(options.phone, options.message);
    if (!href) {
      return;
    }

    var existing = document.getElementById(CONTAINER_ID);
    if (existing) {
      existing.remove();
    }

    injectStyles();

    var container = document.createElement('div');
    container.id = CONTAINER_ID;

    var link = document.createElement('a');
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.className = 'crowd-wa-btn';
    link.setAttribute('aria-label', options.label || DEFAULT_LABEL);

    link.appendChild(createWhatsAppIcon());

    var text = document.createElement('span');
    text.textContent = options.label || DEFAULT_LABEL;
    link.appendChild(text);

    container.appendChild(link);
    document.body.appendChild(container);
  }

  function initFromScriptTag() {
    var script = document.currentScript;
    if (!script) {
      return;
    }
    var phone = script.getAttribute('data-phone');
    if (!phone) {
      return;
    }
    var message = script.getAttribute('data-message') || DEFAULT_MESSAGE;
    var label = script.getAttribute('data-label') || DEFAULT_LABEL;

    var mount = function () {
      renderWidget({ phone: phone, message: message, label: label });
    };

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', mount, { once: true });
    } else {
      mount();
    }
  }

  window.CrowdWhatsAppWidget = {
    init: function (options) {
      var opts = options || {};
      renderWidget({
        phone: opts.phone,
        message: opts.message || DEFAULT_MESSAGE,
        label: opts.label || DEFAULT_LABEL,
      });
    },
  };

  initFromScriptTag();
})();
