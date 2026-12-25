// Privacy rules and body limits for the web SDK and for log exports.
// One plain script on purpose: scripts/patch-sdk-network.mjs inlines it at the
// top of the SDK bundle, and log-format.js imports it for its side effect.
// No regex lookbehind (Safari before 16.4 cannot parse it).
(function (root) {
  'use strict';
  if (root.PageSpyPrivacyCore) return;

  var MARK = '<redacted>';
  var MAX_BODY = 2097152;
  var PREVIEW = 204800;
  var POLICY_MAX = 65536;
  var KEYS = (
    'password passwd pwd new_password old_password current_password ' +
    'confirm_password secret client_secret client_assertion private_key ' +
    'authorization cookie set_cookie jwt bearer_token access_token ' +
    'refresh_token id_token auth_token session_id session_token csrf_token ' +
    'xsrf_token token api_key apikey otp pin cvv cvv2'
  ).split(' ');
  var HEADERS = (
    'authorization proxy-authorization cookie set-cookie x-api-key ' +
    'x-auth-token x-access-token x-csrf-token x-xsrf-token x-session-token ' +
    'x-session-id'
  ).split(' ');
  var LINE_HEADERS = [
    'authorization',
    'proxyauthorization',
    'cookie',
    'setcookie',
  ];
  var PATTERNS = {
    jwt: true,
    auth_scheme: true,
    named_value: true,
    url_userinfo: true,
    card: true,
    phone: false,
    iran_national_id: false,
  };

  var has = function (object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
  };
  var norm = function (name) {
    return String(name).toLowerCase().replace(/[_-]/g, '');
  };
  var list = function (value) {
    return Array.isArray(value)
      ? value.filter(function (item) {
          return typeof item === 'string' && item;
        })
      : [];
  };
  var size = function (value) {
    return typeof value === 'number' && value >= 0 ? Math.floor(value) : null;
  };
  var limitList = function (value) {
    if (Array.isArray(value)) return value.filter(Array.isArray);
    if (!value || typeof value !== 'object') return [];
    return Object.keys(value).map(function (key) {
      return [key, value[key]];
    });
  };

  var developer = {};
  var policy = { version: 0 };
  var rules;

  var build = function () {
    var keys = Object.create(null);
    var headers = Object.create(null);
    var enabled = {};
    KEYS.concat(list(developer.keys), list(policy.keys)).forEach(function (k) {
      keys[norm(k)] = true;
    });
    HEADERS.concat(list(developer.headers), list(policy.headers)).forEach(
      function (h) {
        headers[h.toLowerCase()] = true;
      },
    );
    var off = list(developer.disablePatterns);
    Object.keys(PATTERNS).forEach(function (id) {
      enabled[id] =
        (PATTERNS[id] || list(developer.patterns).indexOf(id) >= 0) &&
        off.indexOf(id) < 0;
    });
    // The server can only add: it wins over the developer's disablePatterns.
    list(policy.patterns).forEach(function (id) {
      if (has(PATTERNS, id)) enabled[id] = true;
    });
    var max = size(developer.maxBodyBytes);
    var preview = size(developer.bodyPreviewBytes);
    rules = {
      keys: keys,
      headers: headers,
      patterns: enabled,
      maxBodyBytes: max === null ? MAX_BODY : max,
      bodyPreviewBytes: preview === null ? PREVIEW : preview,
      urlLimits: limitList(developer.urlLimits),
      redactor:
        typeof developer.redactor === 'function' ? developer.redactor : null,
      cap: size(policy.maxBodyBytes),
    };
  };

  var configure = function (options) {
    developer = options || {};
    build();
  };

  var setPolicy = function (data) {
    if (!data || typeof data !== 'object') return;
    var names = function (value) {
      return list(value)
        .filter(function (item) {
          return /^[A-Za-z0-9_.-]{1,64}$/.test(item);
        })
        .slice(0, 100);
    };
    var max = data.maxBodyBytes;
    policy = {
      version: size(data.version) || 0,
      keys: names(data.keys),
      headers: names(data.headers),
      patterns: list(data.patterns),
      maxBodyBytes:
        typeof max === 'number' && max % 1 === 0 && max >= 0 && max <= MAX_BODY
          ? max
          : null,
    };
    build();
  };

  var isSecret = function (name) {
    var text = String(name);
    return !!(rules.keys[norm(text)] || rules.headers[text.toLowerCase()]);
  };

  // Empty, null, booleans and hidden values carry nothing worth hiding.
  var isBlank = function (value) {
    return (
      value === null ||
      value === undefined ||
      value === '' ||
      value === MARK ||
      typeof value === 'boolean'
    );
  };

  // ---- text patterns (all linear) -----------------------------------------
  var hideJwt = function (text) {
    if (text.indexOf('eyJ') < 0) return text;
    return text.replace(/[A-Za-z0-9_.-]+/g, function (run) {
      if (run.indexOf('eyJ') < 0) return run;
      var parts = run.split('.');
      var out = [];
      for (var i = 0; i < parts.length; i += 1) {
        var at = parts[i].indexOf('eyJ');
        if (
          at >= 0 &&
          i + 2 < parts.length &&
          parts[i + 1].indexOf('eyJ') === 0
        ) {
          out.push(parts[i].slice(0, at) + MARK);
          // header.payload.signature, or five parts for JWE
          var last = Math.min(
            i + (parts.length - i >= 5 ? 4 : 2),
            parts.length - 1,
          );
          i = last;
        } else {
          out.push(parts[i]);
        }
      }
      return out.join('.');
    });
  };

  var hideAuth = function (text) {
    return text.replace(
      /(bearer|basic)([ \t]+)([A-Za-z0-9._~+\/=-]{8,})/gi,
      function (all, scheme, gap, token, offset) {
        if (offset > 0 && /[A-Za-z0-9]/.test(text.charAt(offset - 1))) {
          return all;
        }
        var core = token.replace(/\.+$/, '');
        var rest = core.slice(1);
        var looksSecret =
          core.length >= 8 &&
          (/[0-9._~+\/=-]/.test(core) ||
            (/[A-Z]/.test(rest) && /[a-z]/.test(rest)));
        return looksSecret
          ? scheme + gap + MARK + token.slice(core.length)
          : all;
      },
    );
  };

  var NAME_CHAR = /[A-Za-z0-9_.-]/;

  // "auth.token" counts when its last segment is a secret name. `longer` means
  // the start of the name was not read, so only that segment can be judged.
  var isNamed = function (name, longer) {
    if (!longer && isSecret(name)) return true;
    var dot = name.lastIndexOf('.');
    return dot >= 0 && isSecret(name.slice(dot + 1));
  };

  var closingBracket = function (text, start) {
    var depth = 0;
    var quote = '';
    for (var i = start; i < text.length; i += 1) {
      var c = text.charAt(i);
      if (quote) {
        if (c === '\\') i += 1;
        else if (c === quote) quote = '';
      } else if (c === '"') quote = c;
      else if (c === '{' || c === '[') depth += 1;
      else if (c === '}' || c === ']') {
        depth -= 1;
        if (!depth) return i + 1;
      }
    }
    return text.length;
  };

  // Finds each ":" or "=", reads the name behind it and the value after it.
  var hideNamed = function (text) {
    var separator = /[:=]/g;
    var out = '';
    var done = 0;
    var match;
    while ((match = separator.exec(text))) {
      var at = match.index;
      var end = at;
      while (end > 0 && (text[end - 1] === ' ' || text[end - 1] === '\t'))
        end -= 1;
      if (text[end - 1] === '"' || text[end - 1] === "'") end -= 1;
      if (text[end - 1] === '\\') end -= 1;
      var start = end;
      while (
        start > 0 &&
        end - start <= 64 &&
        NAME_CHAR.test(text[start - 1])
      ) {
        start -= 1;
      }
      if (start === end) continue;
      var name = text.slice(start, end);
      if (!isNamed(name, start > 0 && NAME_CHAR.test(text[start - 1])))
        continue;
      name = name.slice(name.lastIndexOf('.') + 1) || name;

      var from = at + 1;
      while (text[from] === ' ' || text[from] === '\t') from += 1;
      var to;
      var c = text[from];
      if (c === '\\' && text[from + 1] === '"') {
        from += 2;
        to = text.indexOf('\\"', from);
        while (to > 0 && text[to - 1] === '\\')
          to = text.indexOf('\\"', to + 2);
        if (to < 0) to = text.length;
      } else if (c === '"' || c === "'") {
        from += 1;
        to = from;
        while (to < text.length && text[to] !== c)
          to += text[to] === '\\' ? 2 : 1;
        to = Math.min(to, text.length);
      } else if (c === '{' || c === '[') {
        to = closingBracket(text, from);
      } else {
        if (c === '=') continue;
        var stop =
          LINE_HEADERS.indexOf(norm(name)) >= 0 ? /[\r\n]/g : /[\s,;&}\])]/g;
        stop.lastIndex = from;
        var found = stop.exec(text);
        to = found ? found.index : text.length;
      }
      var value = text.slice(from, to);
      if (!value || /^(null|true|false|undefined)$/.test(value)) continue;
      // A printf placeholder is not the secret; the argument after it is.
      if (value === MARK || /^%[\d.]*[sdifoOjc]$/.test(value)) continue;
      out += text.slice(done, from) + MARK;
      done = to;
      separator.lastIndex = Math.max(to, at + 1);
    }
    return done ? out + text.slice(done) : text;
  };

  var hideUserinfo = function (text) {
    if (text.indexOf('://') < 0) return text;
    return text.replace(
      /(:\/\/[^\s\/?#:@"'<>]*:)[^\s\/?#"'<>]+@/g,
      '$1' + MARK + '@',
    );
  };

  var luhn = function (digits) {
    var sum = 0;
    for (var i = 0; i < digits.length; i += 1) {
      var n = digits.charCodeAt(digits.length - 1 - i) - 48;
      if (i % 2) n = n * 2 > 9 ? n * 2 - 9 : n * 2;
      sum += n;
    }
    return sum % 10 === 0;
  };

  // True when the match is glued to a letter, a digit, or a dotted number.
  var glued = function (text, start, end) {
    var before = text.charAt(start - 1);
    var after = text.charAt(end);
    return (
      /[A-Za-z0-9.]/.test(before) ||
      /[A-Za-z0-9]/.test(after) ||
      (after === '.' && /[0-9]/.test(text.charAt(end + 1)))
    );
  };

  var hideRuns = function (text, pattern, test) {
    return text.replace(pattern, function (run, offset) {
      return !glued(text, offset, offset + run.length) && test(run)
        ? MARK
        : run;
    });
  };

  var hideCard = function (text) {
    return hideRuns(text, /\d(?:[ -]?\d)*/g, function (run) {
      var digits = run.replace(/[ -]/g, '');
      return (
        digits.length >= 13 &&
        digits.length <= 19 &&
        /^[2-6]/.test(digits) &&
        luhn(digits)
      );
    });
  };

  var hidePhone = function (text) {
    var international = text.replace(
      /\+\d(?:[ -]?\d)*/g,
      function (run, offset) {
        var count = run.replace(/\D/g, '').length;
        var next = text.charAt(offset + run.length);
        return count >= 9 && count <= 15 && !/[A-Za-z]/.test(next) ? MARK : run;
      },
    );
    return hideRuns(international, /\d+/g, function (run) {
      return run.length === 11 && run.indexOf('09') === 0;
    });
  };

  var hideNationalId = function (text) {
    return hideRuns(text, /\d+/g, function (run) {
      if (run.length !== 10 || /^(\d)\1{9}$/.test(run)) return false;
      var sum = 0;
      for (var i = 0; i < 9; i += 1) sum += Number(run[i]) * (10 - i);
      var rest = sum % 11;
      return Number(run[9]) === (rest < 2 ? rest : 11 - rest);
    });
  };

  var STEPS = [
    ['jwt', hideJwt],
    ['auth_scheme', hideAuth],
    ['named_value', hideNamed],
    ['url_userinfo', hideUserinfo],
    ['card', hideCard],
    ['phone', hidePhone],
    ['iran_national_id', hideNationalId],
  ];

  var runPatterns = function (text) {
    for (var i = 0; i < STEPS.length; i += 1) {
      if (rules.patterns[STEPS[i][0]]) text = STEPS[i][1](text);
    }
    return text;
  };

  var patternText = function (text) {
    if (text.indexOf('data:') < 0) return runPatterns(text);
    return text
      .split(/(data:[\w.+\/-]*(?:;[ \t]*[\w.+=-]+)*,[A-Za-z0-9+\/=%_-]*)/)
      .map(function (part, index) {
        return index % 2 ? part : runPatterns(part);
      })
      .join('');
  };

  var redactText = function (text) {
    try {
      var out = patternText(String(text));
      return rules.redactor ? String(rules.redactor(out)) : out;
    } catch (error) {
      return MARK;
    }
  };

  // Name rules for JSON held inside a string, then the text patterns.
  var redactString = function (text, depth) {
    var first = text.charAt(0);
    if ((first === '{' || first === '[') && text.length <= MAX_BODY) {
      var parsed;
      try {
        parsed = JSON.parse(text);
      } catch (error) {
        parsed = undefined;
      }
      if (parsed && typeof parsed === 'object') {
        var clean = walk(parsed, [], depth + 1);
        var next = JSON.stringify(clean);
        if (next !== JSON.stringify(parsed)) text = next;
      }
    }
    return redactText(text);
  };

  var isBinary = function (value) {
    return (
      (typeof ArrayBuffer !== 'undefined' &&
        (value instanceof ArrayBuffer || ArrayBuffer.isView(value))) ||
      (typeof Blob !== 'undefined' && value instanceof Blob)
    );
  };

  var walk = function (value, stack, depth) {
    if (typeof value === 'string') return redactString(value, depth);
    if (!value || typeof value !== 'object') return value;
    if (depth > 100) return MARK;
    if (stack.indexOf(value) >= 0) return '[Circular]';
    if (isBinary(value)) return value;
    stack.push(value);
    var result;
    var child = function (item) {
      return walk(item, stack, depth + 1);
    };
    if (Array.isArray(value)) {
      if (
        value.length === 2 &&
        typeof value[0] === 'string' &&
        isSecret(value[0])
      ) {
        result = [value[0], isBlank(value[1]) ? value[1] : MARK];
      } else {
        result = value.map(child);
      }
    } else if (typeof value.toJSON === 'function') {
      result = child(value.toJSON());
    } else if (typeof Map === 'function' && value instanceof Map) {
      result = child(Array.from(value));
    } else if (typeof Set === 'function' && value instanceof Set) {
      result = child(Array.from(value));
    } else {
      var names = Object.keys(value);
      if (value instanceof Error)
        names = ['name', 'message', 'stack'].concat(names);
      var label = typeof value.name === 'string' ? value.name : value.key;
      var labelled = typeof label === 'string' && isSecret(label);
      result = {};
      names.forEach(function (key) {
        var item;
        try {
          item = value[key];
        } catch (error) {
          item = MARK;
        }
        var secret = isSecret(key) || (labelled && key === 'value');
        var safe = secret ? (isBlank(item) ? item : MARK) : child(item);
        Object.defineProperty(result, key, {
          value: safe,
          enumerable: true,
          writable: true,
          configurable: true,
        });
      });
    }
    stack.pop();
    return result;
  };

  // Deep copy of any value with secrets hidden. Never touches the original.
  var redact = function (value) {
    try {
      return walk(value, [], 0);
    } catch (error) {
      return MARK;
    }
  };

  // ---- body limits ---------------------------------------------------------
  var limitFor = function (url) {
    var max = rules.maxBodyBytes;
    for (var i = 0; i < rules.urlLimits.length; i += 1) {
      var entry = rules.urlLimits[i];
      if (String(url || '').indexOf(entry[0]) >= 0 && size(entry[1]) !== null) {
        max = size(entry[1]);
        break;
      }
    }
    if (rules.cap !== null) max = Math.min(max, rules.cap);
    return { max: max, preview: Math.min(rules.bodyPreviewBytes, max) };
  };

  // UTF-8 size, and the index where `max` bytes end. Never splits a pair.
  var measure = function (text, max) {
    var total = 0;
    var end = -1;
    for (var i = 0; i < text.length; i += 1) {
      var code = text.charCodeAt(i);
      var width = code < 128 ? 1 : code < 2048 ? 2 : 3;
      var pair = code >= 0xd800 && code < 0xdc00 && i + 1 < text.length;
      if (pair) width = 4;
      if (end < 0 && total + width > max) end = i;
      total += width;
      if (pair) i += 1;
    }
    return { total: total, end: end < 0 ? text.length : end };
  };

  var trimTail = function (text) {
    var i = text.length;
    while (i > 0 && !/[\s,;&{}\[\]"]/.test(text[i - 1])) i -= 1;
    return text.slice(0, i);
  };

  // Moves a cut back so that it never leaves part of a hidden-value marker.
  var wholeMarks = function (text, end) {
    var at = text.lastIndexOf('<', end - 1);
    return at >= 0 &&
      at + MARK.length > end &&
      text.substr(at, MARK.length) === MARK
      ? at
      : end;
  };

  // The name rules alone, for an object too big to copy: a cut JSON string
  // can no longer be parsed, so names have to be hidden before it is cut.
  var hideNames = function (key, value) {
    if (key && isSecret(key) && !isBlank(value)) return MARK;
    if (Array.isArray(value)) {
      return value.length === 2 &&
        typeof value[0] === 'string' &&
        isSecret(value[0]) &&
        !isBlank(value[1])
        ? [value[0], MARK]
        : value;
    }
    if (value && typeof value === 'object' && !isBlank(value.value)) {
      var label = typeof value.name === 'string' ? value.name : value.key;
      if (typeof label === 'string' && isSecret(label)) {
        var copy = {};
        Object.keys(value).forEach(function (name) {
          copy[name] = name === 'value' ? MARK : value[name];
        });
        return copy;
      }
    }
    return value;
  };

  // JSON with the name rules applied, given up once it passes `max` characters.
  var serialize = function (value, max) {
    var out = [];
    var length = 0;
    var stack = [];
    var push = function (piece) {
      out.push(piece);
      length += piece.length;
    };
    var string = function (text) {
      var room = max - length;
      if (text.length <= room) return push(JSON.stringify(text));
      var keep = room + 1;
      if (/[\ud800-\udbff]/.test(text.charAt(keep - 1))) keep += 1;
      push(JSON.stringify(text.slice(0, keep)).slice(0, -1));
    };
    var skipped = function (item) {
      return (
        item === undefined ||
        typeof item === 'function' ||
        typeof item === 'symbol'
      );
    };
    var prepare = function (key, item) {
      if (item && typeof item.toJSON === 'function') item = item.toJSON(key);
      return hideNames(key, item);
    };
    var visit = function (item) {
      if (typeof item === 'string') return string(item);
      if (!item || typeof item !== 'object') {
        return push(JSON.stringify(item) || 'null');
      }
      if (stack.length > 100 || stack.indexOf(item) >= 0) {
        throw new Error('cannot serialise');
      }
      stack.push(item);
      var array = Array.isArray(item);
      var keys = array ? null : Object.keys(item);
      var count = array ? item.length : keys.length;
      var first = true;
      push(array ? '[' : '{');
      for (var i = 0; i < count && length <= max; i += 1) {
        var key = array ? String(i) : keys[i];
        var next = prepare(key, item[key]);
        if (!array && skipped(next)) continue;
        if (!first) push(',');
        first = false;
        if (!array) {
          string(key);
          push(':');
        }
        visit(skipped(next) ? null : next);
      }
      if (length <= max) push(array ? ']' : '}');
      stack.pop();
    };
    visit(prepare('', value));
    return { text: out.join(''), over: length > max };
  };

  // text is a whole body, or (incomplete) the start of one.
  var cutText = function (text, url, incomplete, total) {
    var limit = limitFor(url);
    var measured = measure(text, limit.max);
    if (!incomplete && measured.total <= limit.max) {
      return { body: redactString(text, 0), truncated: null };
    }
    // Buffer no more than the preview needs, plus room for a long secret.
    var buffer = trimTail(
      text.slice(0, Math.min(measured.end, limit.preview + 65536)),
    );
    var safe = limit.preview ? redactText(buffer) : '';
    var body = safe.slice(
      0,
      wholeMarks(safe, measure(safe, limit.preview).end),
    );
    return {
      body: body,
      truncated: {
        kept: measure(body, 0).total,
        total: total !== undefined ? total : measured.total,
      },
    };
  };

  var human = function (bytes) {
    if (bytes < 1024) return bytes + ' B';
    var unit = bytes < 1048576 ? 'KB' : 'MB';
    var n = bytes / (unit === 'KB' ? 1024 : 1048576);
    return Math.round(n * 10) / 10 + ' ' + unit;
  };

  var reason = function (cut) {
    var from = cut.total === null ? '' : ' of ' + human(cut.total);
    return 'First ' + human(cut.kept) + from;
  };

  // An SSE stream also starts with "data:", so match the URL shape.
  var DATA_URL = /^data:([\w.+\/-]*)((?:;[ \t]*[\w.+-]+(?:="?[\w.+-]*"?)?)*),/;

  var toBase64 = function (text) {
    var bytes = new TextEncoder().encode(text);
    var out = '';
    for (var i = 0; i < bytes.length; i += 8192) {
      out += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
    }
    return btoa(out);
  };

  // Blob bodies arrive as data URLs. Text inside is read (no further than the
  // limit), cleaned and encoded again, because the panel shows a blob response
  // only from a data URL. Media and binary stay exactly as they are.
  var dataUrl = function (value, parts, url) {
    var same = { body: value, truncated: null };
    var type = parts[1].toLowerCase();
    var textual = /^text\/|json|xml|javascript|x-www-form-urlencoded/.test(
      type,
    );
    var unknown = !type || type === 'application/octet-stream';
    if (/^(image|video|audio|font)\//.test(type) && type.indexOf('svg') < 0) {
      return same;
    }
    if (!textual && !unknown) return same;

    var limit = limitFor(url);
    var comma = parts[0].length - 1;
    var from = comma + 1;
    var base64 = /;[ \t]*base64/i.test(parts[2]);
    var total = null;
    var more = false;
    var text;
    try {
      if (base64) {
        var length = value.length - from;
        var padding =
          value.slice(-2) === '==' ? 2 : value.slice(-1) === '=' ? 1 : 0;
        total = Math.floor((length * 3) / 4) - padding;
        more = total > limit.max;
        var raw = atob(
          more
            ? value.substr(from, Math.ceil(limit.max / 3) * 4)
            : value.slice(from),
        );
        var bytes = new Uint8Array(more ? limit.max : raw.length);
        for (var i = 0; i < bytes.length; i += 1) bytes[i] = raw.charCodeAt(i);
        // stream: a character cut in half at the end is not an error.
        text = new TextDecoder('utf-8', { fatal: unknown }).decode(bytes, {
          stream: more,
        });
      } else {
        var room = limit.max * 3;
        more = value.length - from > room;
        var encoded = value.slice(from, more ? from + room : value.length);
        text = decodeURIComponent(more ? encoded.replace(/%.?$/, '') : encoded);
      }
    } catch (error) {
      // Not UTF-8 text after all: binary of an unknown type.
      return unknown ? same : { body: MARK, truncated: null };
    }
    if (unknown && /[\x00-\x08\x0e-\x1a\x1c-\x1f]/.test(text)) return same;

    var cut = cutText(text, url, more, more ? total : undefined);
    if (!cut.truncated && cut.body === text) return same;
    var head = value.slice(0, comma).replace(/;[ \t]*base64/i, '');
    return {
      body: cut.body ? head + ';base64,' + toBase64(cut.body) : '',
      truncated: cut.truncated,
    };
  };

  // Returns a copy of a body value, cut to the limits and redacted.
  var body = function (value, url) {
    try {
      if (value === null || value === undefined || value === '') {
        return { body: value, truncated: null };
      }
      if (typeof value === 'string') {
        // Binary and media arrive as data URLs and keep their own cap.
        var parts = DATA_URL.exec(value);
        if (parts) return dataUrl(value, parts, url);
        return cutText(value, url, false);
      }
      if (typeof value !== 'object' || isBinary(value)) {
        return { body: value, truncated: null };
      }
      var limit = limitFor(url);
      var json = serialize(value, limit.max);
      var bytes = json.over ? null : measure(json.text, limit.max).total;
      if (!json.over && bytes <= limit.max) {
        return { body: redact(value), truncated: null };
      }
      // The full size of an object that was given up on is not known.
      return cutText(json.text, url, true, bytes);
    } catch (error) {
      return { body: MARK, truncated: null };
    }
  };

  // Reads at most the limit from a clone the caller owns, then lets it go.
  var readBody = function (response, url) {
    var limit = limitFor(url).max;
    var header = response.headers && response.headers.get('content-length');
    var total = header && /^\d+$/.test(header) ? Number(header) : null;
    if (!response.body || !response.body.getReader) {
      return response.text().then(function (text) {
        return cutText(text, url, false);
      });
    }
    var reader = response.body.getReader();
    var decoder = new TextDecoder('utf-8');
    var text = '';
    var read = 0;
    var next = function () {
      return reader.read().then(function (part) {
        if (part.done) return cutText(text + decoder.decode(), url, false);
        read += part.value.length;
        if (read <= limit) {
          text += decoder.decode(part.value, { stream: true });
          return next();
        }
        var keep = part.value.length - (read - limit);
        text += decoder.decode(part.value.subarray(0, keep), { stream: true });
        // Not awaited: a tee only settles once both branches are cancelled.
        reader.cancel().catch(function () {});
        return cutText(text, url, true, total);
      });
    };
    return next();
  };

  // ---- log calls with several parts ----------------------------------------
  // True when the text ends with a secret name followed by ":" or "=".
  var asksForValue = function (text) {
    var end = text.length;
    var space = function () {
      while (end > 0 && /\s/.test(text[end - 1])) end -= 1;
    };
    space();
    if (text[end - 1] !== ':' && text[end - 1] !== '=') return false;
    end -= 1;
    space();
    if (text[end - 1] === '"' || text[end - 1] === "'") end -= 1;
    var start = end;
    while (start > 0 && end - start <= 64 && NAME_CHAR.test(text[start - 1])) {
      start -= 1;
    }
    return (
      start < end &&
      isNamed(
        text.slice(start, end),
        start > 0 && NAME_CHAR.test(text[start - 1]),
      )
    );
  };

  // Which parts of a log call hold a value that an earlier part names.
  var namedParts = function (values) {
    var hide = Object.create(null);
    if (!rules.patterns.named_value) return hide;
    values.forEach(function (part, index) {
      if (typeof part !== 'string') return;
      var trimmed = part.trim();
      if ((trimmed && isNamed(trimmed)) || asksForValue(trimmed)) {
        hide[index + 1] = true;
      }
      if (part.indexOf('%') < 0) return;
      var placeholder = /%(%|[\d.]*[sdifoOjc])/g;
      var taken = 0;
      var match;
      while ((match = placeholder.exec(part))) {
        if (match[1] === '%') continue;
        taken += 1;
        var before = part.slice(Math.max(0, match.index - 100), match.index);
        if (asksForValue(before)) hide[index + taken] = true;
      }
    });
    return hide;
  };

  // The raw arguments of a log call, with named values replaced by the marker.
  var parts = function (args) {
    try {
      var list = Array.prototype.slice.call(args);
      var hide = namedParts(list);
      return list.map(function (part, index) {
        return hide[index] && !isBlank(part) ? MARK : part;
      });
    } catch (error) {
      return [MARK];
    }
  };

  // The same for console atoms. A hidden object becomes a plain string with no
  // __atomId, so there is nothing left for the panel to expand.
  var isAtom = function (node) {
    return !!(
      node &&
      typeof node === 'object' &&
      typeof node.type === 'string' &&
      'value' in node &&
      ('id' in node || '__atomId' in node)
    );
  };

  var atomParts = function (logs) {
    var values = logs.map(function (node) {
      if (!isAtom(node)) return node;
      return /^(null|undefined|boolean)$/.test(node.type) ? null : node.value;
    });
    var hide = namedParts(values);
    return logs.map(function (node, index) {
      if (!hide[index] || isBlank(values[index])) return redact(node);
      return isAtom(node) ? hidden(node.id) : MARK;
    });
  };

  var consoleData = function (data) {
    var rest = {};
    Object.keys(data).forEach(function (key) {
      if (key !== 'logs') rest[key] = data[key];
    });
    var out = redact(rest);
    out.logs = atomParts(data.logs);
    return out;
  };

  // ---- messages -----------------------------------------------------------
  var hidden = function (id) {
    return { id: id, type: 'string', value: MARK };
  };

  var atomText = function (node) {
    var value = node && node.value;
    if (value && typeof value === 'object') value = value.value;
    if (value && typeof value === 'object') value = value.value;
    return typeof value === 'string' ? value : null;
  };

  // Expanded object: property name -> property node.
  var atomDetail = function (detail) {
    if (!detail || typeof detail !== 'object') return detail;
    var secret = Object.create(null);
    Object.keys(detail).forEach(function (name) {
      if (isSecret(name)) secret[name] = true;
    });
    [
      ['key', 'value'],
      ['name', 'value'],
      ['0', '1'],
    ].forEach(function (pair) {
      var label = atomText(detail[pair[0]]);
      if (label !== null && isSecret(label) && detail[pair[1]]) {
        secret[pair[1]] = true;
      }
    });
    var out = {};
    Object.keys(detail).forEach(function (name) {
      var node = detail[name];
      var safe = node;
      if (secret[name] && node && typeof node === 'object') {
        safe = {};
        Object.keys(node).forEach(function (key) {
          safe[key] = node[key];
        });
        safe.value = { value: hidden(node.id), enumerable: true };
      } else {
        safe = redact(node);
      }
      Object.defineProperty(out, name, { value: safe, enumerable: true });
    });
    return out;
  };

  var network = function (data) {
    var bodies = {
      requestPayload: 'requestTruncated',
      response: 'responseTruncated',
    };
    var out = {};
    Object.keys(data).forEach(function (key) {
      if (!has(bodies, key)) out[key] = redact(data[key]);
    });
    Object.keys(bodies).forEach(function (key) {
      if (!has(data, key)) return;
      var flag = bodies[key];
      // Already cut on an earlier pass: only hide again.
      if (data[flag]) {
        out[key] = redact(data[key]);
        return;
      }
      var result = body(data[key], data.url);
      out[key] = result.body;
      if (result.truncated) {
        out[flag] = result.truncated;
        if (key === 'response') out.responseReason = reason(result.truncated);
      }
    });
    return out;
  };

  // One pass over the tags: each search starts where the last tag ended.
  var inputTags = function (text, change) {
    var open = /<input\b/gi;
    var out = '';
    var done = 0;
    var match;
    while ((match = open.exec(text))) {
      var end = open.lastIndex;
      var quote = '';
      for (; end < text.length; end += 1) {
        var c = text[end];
        if (quote) {
          if (c === quote) quote = '';
        } else if (c === '"' || c === "'") quote = c;
        else if (c === '>') break;
      }
      end += 1;
      out +=
        text.slice(done, match.index) + change(text.slice(match.index, end));
      done = end;
      open.lastIndex = end;
    }
    return done ? out + text.slice(done) : text;
  };

  var html = function (text) {
    var value = /(\svalue\s*=\s*)("[^"]*"?|'[^']*'?|[^\s>]+)/gi;
    var cleaned = inputTags(text, function (tag) {
      var named = /\s(?:name|id)\s*=\s*["']?([A-Za-z0-9_.-]+)/i.exec(tag);
      var secret =
        /\stype\s*=\s*["']?password\b/i.test(tag) ||
        (named && isSecret(named[1]));
      return secret ? tag.replace(value, '$1"' + MARK + '"') : tag;
    });
    return redactText(cleaned);
  };

  // A PageSpy message body, by message type.
  var payload = function (type, data) {
    try {
      if (/^atom-detail/.test(type)) return atomDetail(data);
      if (type === 'console' && data && Array.isArray(data.logs)) {
        return consoleData(data);
      }
      if (type === 'network' && data && typeof data === 'object') {
        return network(data);
      }
      if (type === 'page' && data && typeof data.html === 'string') {
        return { html: html(data.html), location: redact(data.location) };
      }
      return redact(data);
    } catch (error) {
      return MARK;
    }
  };

  var message = function (item) {
    if (!item || typeof item !== 'object') return item;
    var out = {};
    Object.keys(item).forEach(function (key) {
      out[key] = item[key];
    });
    out.data = payload(String(item.type), item.data);
    return out;
  };

  // ---- wire and policy -----------------------------------------------------
  var installed = false;

  var readCapped = function (response) {
    if (!response.body || !response.body.getReader) {
      return response.text().then(function (text) {
        if (measure(text, 0).total > POLICY_MAX) throw new Error('too large');
        return text;
      });
    }
    var reader = response.body.getReader();
    var decoder = new TextDecoder('utf-8');
    var text = '';
    var read = 0;
    var next = function () {
      return reader.read().then(function (part) {
        if (part.done) return text + decoder.decode();
        read += part.value.length;
        if (read > POLICY_MAX) {
          reader.cancel().catch(function () {});
          throw new Error('too large');
        }
        text += decoder.decode(part.value, { stream: true });
        return next();
      });
    };
    return next();
  };

  // Resolves either way; a failure keeps the last known rules.
  var fetchPolicy = function (base, fetcher) {
    var controller =
      typeof AbortController === 'function' ? new AbortController() : null;
    var timer;
    var timeout = new Promise(function (resolve, reject) {
      timer = setTimeout(function () {
        if (controller) controller.abort();
        reject(new Error('timeout'));
      }, 5000);
    });
    var request = fetcher(base + '/api/v1/privacy-policy', {
      signal: controller ? controller.signal : undefined,
    })
      .then(function (response) {
        if (!response.ok) throw new Error('status');
        return readCapped(response);
      })
      .then(function (text) {
        var reply = JSON.parse(text);
        if (reply && reply.success) setPolicy(reply.data);
      });
    return Promise.race([request, timeout])
      .catch(function () {})
      .then(function () {
        clearTimeout(timer);
      });
  };

  var redactUrl = function (url) {
    var text = String(url);
    var at = text.indexOf('?');
    if (at < 0) return redactText(text);
    var query = new URLSearchParams(text.slice(at + 1));
    var clean = new URLSearchParams();
    query.forEach(function (value, key) {
      clean.append(key, isSecret(key) && value ? MARK : redactText(value));
    });
    return redactText(text.slice(0, at)) + '?' + clean.toString();
  };

  // Text patterns on each query value, so group and name still match what the
  // panel expects. A parameter with nothing to hide is left byte for byte.
  var scrubQuery = function (url) {
    var text = String(url);
    var at = text.indexOf('?');
    if (at < 0) return text;
    var query = text
      .slice(at + 1)
      .split('&')
      .map(function (pair) {
        var eq = pair.indexOf('=');
        if (eq < 0) return pair;
        try {
          var value = decodeURIComponent(
            pair.slice(eq + 1).replace(/\+/g, ' '),
          );
          var clean = redactText(value);
          return clean === value
            ? pair
            : pair.slice(0, eq + 1) + encodeURIComponent(clean);
        } catch (error) {
          return pair.slice(0, eq + 1) + encodeURIComponent(MARK);
        }
      });
    return text.slice(0, at + 1) + query.join('&');
  };

  // One outgoing frame of a PageSpy socket.
  var frame = function (text, getters) {
    var envelope;
    try {
      envelope = JSON.parse(text);
      var content = envelope.content;
      if (envelope.type === 'updateRoomInfo') {
        var info = content.info;
        info.tags = info.tags || {};
        info.tags.privacy = String(policy.version);
        return JSON.stringify(envelope);
      }
      var item = content && content.data;
      if (!item || typeof item !== 'object' || item.data === undefined) {
        return text;
      }
      var getter = /^atom-getter-(.*)$/.exec(String(item.type));
      if (getter) {
        var key = getters && getters[getter[1]];
        // An answer whose property name is unknown stays hidden.
        content.data = message(item);
        if (key === undefined || isSecret(key)) {
          content.data.data = hidden(item.data && item.data.id);
        }
      } else {
        content.data = message(item);
      }
      return JSON.stringify(envelope);
    } catch (error) {
      if (envelope && envelope.content && envelope.content.data) {
        envelope.content.data.data = MARK;
        return JSON.stringify(envelope);
      }
      return text === 'ping' ? text : JSON.stringify(MARK);
    }
  };

  var install = function () {
    if (installed) return;
    installed = true;
    configure(root.PageSpyPrivacy);
    var nativeFetch = root.fetch && root.fetch.bind(root);
    var Socket = root.WebSocket;

    if (typeof Socket === 'function') {
      var Guarded = function (url, protocols) {
        var socket =
          protocols === undefined
            ? new Socket(url)
            : new Socket(url, protocols);
        var address = String(url);
        var at = address.indexOf('/api/v1/ws/');
        if (at < 0) return socket;
        var getters = Object.create(null);
        var lastInfo = null;
        var send = socket.send;
        socket.addEventListener('message', function (event) {
          try {
            var incoming = JSON.parse(event.data).content.data;
            if (incoming.type === 'atom-getter') {
              getters[incoming.data.id] = incoming.data.key;
            }
          } catch (error) {}
        });
        socket.send = function (data) {
          if (typeof data !== 'string') return send.call(socket, data);
          if (data.indexOf('"updateRoomInfo"') >= 0) lastInfo = data;
          return send.call(socket, frame(data, getters));
        };
        if (nativeFetch) {
          var base = address.slice(0, at).replace(/^ws/i, 'http');
          fetchPolicy(base, nativeFetch).then(function () {
            // The room may have been described before the policy arrived.
            if (lastInfo && socket.readyState === 1) {
              send.call(socket, frame(lastInfo, getters));
            }
          });
        }
        return socket;
      };
      Guarded.prototype = Socket.prototype;
      ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'].forEach(function (name, i) {
        Guarded[name] = i;
      });
      root.WebSocket = Guarded;
    }

    // These request URLs carry the page title, URL, device name and group.
    var cleanUrl = function (url) {
      var text =
        typeof URL === 'function' && url instanceof URL ? url.href : url;
      if (typeof text !== 'string') return url;
      if (text.indexOf('/api/v1/log/upload?') >= 0) return redactUrl(text);
      if (text.indexOf('/api/v1/room/create?') >= 0) return scrubQuery(text);
      return url;
    };
    if (nativeFetch) {
      var currentFetch = root.fetch;
      root.fetch = function (input) {
        var args = Array.prototype.slice.call(arguments);
        args[0] = cleanUrl(input);
        return currentFetch.apply(this || root, args);
      };
    }
    var Xhr = root.XMLHttpRequest;
    if (Xhr && Xhr.prototype && Xhr.prototype.open) {
      var open = Xhr.prototype.open;
      Xhr.prototype.open = function (method, url) {
        var args = Array.prototype.slice.call(arguments);
        args[1] = cleanUrl(url);
        return open.apply(this, args);
      };
    }
  };

  build();
  if (root.PageSpyPrivacy) configure(root.PageSpyPrivacy);

  root.PageSpyPrivacyCore = {
    MARK: MARK,
    configure: configure,
    setPolicy: setPolicy,
    policyVersion: function () {
      return policy.version;
    },
    fetchPolicy: fetchPolicy,
    isSecret: isSecret,
    text: redactText,
    redact: redact,
    parts: parts,
    html: html,
    url: redactUrl,
    limitFor: limitFor,
    body: body,
    readBody: readBody,
    reason: reason,
    payload: payload,
    message: message,
    frame: frame,
    install: install,
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
