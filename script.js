(function () {
  "use strict";
  var STORAGE_KEY = "classtime.schedule.v1";
  var REMINDER_KEY = "classtime.reminders.v1";
  var SMS_TOKEN_KEY = "classtime.smsToken.v1";
  var days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  var classes = loadClasses();
  var remindersOn = localStorage.getItem(REMINDER_KEY) === "true";
  var smsToken = localStorage.getItem(SMS_TOKEN_KEY) || "";
  var smsEnabled = false;
  var verificationRequestId = "";
  var lastCheck = Date.now();
  var notified = loadNotified();
  var toastTimer;
  var previewUrl = "";

  function loadClasses() {
    try {
      var stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
      if (!Array.isArray(stored)) return [];
      return stored.filter(function (item) {
        return item && typeof item.id === "string" && typeof item.code === "string" &&
          typeof item.name === "string" && typeof item.room === "string" &&
          days.indexOf(item.day) !== -1 && /^\d{2}:\d{2}$/.test(item.start) &&
          /^\d{2}:\d{2}$/.test(item.end);
      });
    } catch (error) {
      console.warn("Could not read the saved class schedule.", error);
      return [];
    }
  }

  function loadNotified() {
    try {
      var stored = JSON.parse(localStorage.getItem("classtime.notified.v1") || "[]");
      return Array.isArray(stored) ? stored : [];
    } catch (error) {
      return [];
    }
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, function (char) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char];
    });
  }

  function saveClasses() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(classes));
    if (smsToken) {
      syncScheduleWithServer().catch(function (error) {
        setSmsStatus("Your schedule is saved here, but SMS reminders could not sync: " + error.message, true);
      });
    }
  }

  function setSmsStatus(message, isError) {
    var status = document.getElementById("sms-status");
    status.textContent = message;
    status.classList.toggle("error", Boolean(isError));
  }

  function smsRequestOptions(method, body) {
    var headers = { "Content-Type": "application/json" };
    if (smsToken) headers.Authorization = "Bearer " + smsToken;
    return {
      method: method,
      headers: headers,
      body: body === undefined ? undefined : JSON.stringify(body)
    };
  }

  async function readApiResponse(response) {
    var result;
    try {
      result = await response.json();
    } catch (error) {
      throw new Error("The SMS server returned an invalid response.");
    }
    if (!response.ok) throw new Error(result.error || "The SMS server request failed.");
    return result;
  }

  async function syncScheduleWithServer() {
    if (!smsToken) return;
    var response = await fetch("/api/schedule", smsRequestOptions("PUT", {
      classes: classes,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Africa/Dar_es_Salaam"
    }));
    await readApiResponse(response);
    setSmsStatus("Your class schedule is synced. SMS reminders are sent 30 minutes before class.");
  }

  function renderSmsStatus(profile) {
    smsEnabled = Boolean(profile.enabled);
    document.getElementById("sms-phone").value = profile.phone || "";
    document.getElementById("sms-code-form").hidden = true;
    document.getElementById("sms-verified-controls").hidden = false;
    document.getElementById("sms-verified-number").textContent =
      "Verified number: " + profile.phone;
    var toggle = document.getElementById("sms-toggle");
    toggle.textContent = smsEnabled ? "Turn off SMS reminders" : "Turn on SMS reminders";
    toggle.setAttribute("aria-pressed", String(smsEnabled));
    setSmsStatus(smsEnabled
      ? "SMS reminders are enabled for this number."
      : "SMS reminders are paused for this number.");
  }

  async function loadSmsProfile() {
    if (!smsToken) return;
    try {
      var response = await fetch("/api/sms/status", smsRequestOptions("GET"));
      var profile = await readApiResponse(response);
      if (!profile.verified) throw new Error("Verify your phone number to enable SMS.");
      renderSmsStatus(profile);
      if (classes.length === 0 && Array.isArray(profile.classes) && profile.classes.length > 0) {
        classes = profile.classes;
        localStorage.setItem(STORAGE_KEY, JSON.stringify(classes));
        renderSchedule();
        renderNextClass();
      } else {
        await syncScheduleWithServer();
      }
    } catch (error) {
      if (error.message === "Verify your phone number to use SMS reminders.") {
        localStorage.removeItem(SMS_TOKEN_KEY);
        smsToken = "";
      }
      setSmsStatus(error.message, true);
    }
  }

  function formatTime(value) {
    var parts = value.split(":");
    var date = new Date();
    date.setHours(Number(parts[0]), Number(parts[1]), 0, 0);
    return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(date);
  }

  function nextClass(now) {
    return classes.map(function (item) {
      var date = new Date(now);
      date.setDate(date.getDate() + (days.indexOf(item.day) - date.getDay() + 7) % 7);
      date.setHours(Number(item.start.slice(0, 2)), Number(item.start.slice(3)), 0, 0);
      if (date <= now) date.setDate(date.getDate() + 7);
      return { item: item, date: date };
    }).sort(function (a, b) { return a.date - b.date; })[0] || null;
  }

  function renderNextClass() {
    var next = nextClass(new Date());
    var title = document.getElementById("next-class");
    var detail = document.getElementById("next-detail");
    var countdown = document.getElementById("countdown");
    if (!next) {
      document.getElementById("next-label").textContent = "UP NEXT";
      title.textContent = "No classes scheduled";
      detail.textContent = "Add a class to see when it’s time to go.";
      countdown.innerHTML = "<strong>--</strong><span>until class</span>";
      return;
    }
    var today = next.date.toDateString() === new Date().toDateString();
    document.getElementById("next-label").textContent = today ? "YOUR NEXT CLASS IS TODAY" : "YOUR NEXT CLASS";
    title.textContent = next.item.name;
    detail.textContent = (today ? "Today" : days[next.date.getDay()]) + " at " + formatTime(next.item.start) +
      " · " + next.item.code + " · " + next.item.room;
    var minutes = Math.max(0, Math.floor((next.date - new Date()) / 60000));
    var hours = Math.floor(minutes / 60);
    var remainder = minutes % 60;
    var daysLeft = Math.floor(hours / 24);
    var value = daysLeft ? daysLeft + "d " + (hours % 24) + "h" : (hours ? hours + "h " + remainder + "m" : remainder + "m");
    countdown.innerHTML = "<strong>" + value + "</strong><span>until class</span>";
  }

  function renderSchedule() {
    var filter = document.getElementById("filter-day").value;
    var matching = classes.filter(function (item) { return filter === "All" || item.day === filter; });
    matching.sort(function (a, b) { return days.indexOf(a.day) - days.indexOf(b.day) || a.start.localeCompare(b.start); });
    var body = document.getElementById("schedule-body");
    document.getElementById("empty-message").hidden = matching.length > 0;
    body.innerHTML = matching.map(function (item) {
      return "<tr><td><span class=\"course-code\">" + escapeHtml(item.code) + "</span><br>" + escapeHtml(item.name) + "</td>" +
        "<td>" + item.day + "</td><td>" + formatTime(item.start) + " – " + formatTime(item.end) + "</td>" +
        "<td>" + escapeHtml(item.room) + "</td><td class=\"actions-cell\">" +
        "<button type=\"button\" class=\"btn-edit\" data-edit=\"" + escapeHtml(item.id) + "\">Edit</button> " +
        "<button type=\"button\" class=\"btn-delete\" data-delete=\"" + escapeHtml(item.id) + "\">Delete</button></td></tr>";
    }).join("");
  }

  function resetForm() {
    document.getElementById("timetable-form").reset();
    document.getElementById("edit-id").value = "";
    document.getElementById("form-title").textContent = "Add New Class";
    document.getElementById("submit-btn").textContent = "Save Class";
    document.getElementById("cancel-btn").style.display = "none";
    document.getElementById("form-error").textContent = "";
  }

  function showReminder(title, message) {
    var old = document.getElementById("reminder-toast");
    if (old) old.remove();
    var toast = document.createElement("div");
    toast.id = "reminder-toast";
    toast.className = "reminder-toast";
    toast.innerHTML = "<strong>" + escapeHtml(title) + "</strong><span>" + escapeHtml(message) + "</span>";
    document.body.appendChild(toast);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toast.remove(); }, 10000);
  }

  function updateReminderButton() {
    var button = document.getElementById("reminder-toggle");
    button.textContent = remindersOn ? "Reminders are on" : "Turn on reminders";
    button.classList.toggle("enabled", remindersOn);
    button.setAttribute("aria-pressed", String(remindersOn));
  }

  function dayFromWord(word) {
    var value = word.toLowerCase().replace(/[^a-z]/g, "");
    var aliases = {
      sun: "Sunday", sunday: "Sunday", mon: "Monday", monday: "Monday",
      tue: "Tuesday", tues: "Tuesday", tuesday: "Tuesday", wed: "Wednesday",
      weds: "Wednesday", wednesday: "Wednesday", thu: "Thursday", thur: "Thursday",
      thurs: "Thursday", thursday: "Thursday", fri: "Friday", friday: "Friday",
      sat: "Saturday", saturday: "Saturday"
    };
    return aliases[value] || "";
  }

  function findDays(text) {
    var found = [];
    text.split(/\s+/).forEach(function (word) {
      var day = dayFromWord(word);
      if (day && found.indexOf(day) === -1) found.push(day);
    });
    return found;
  }

  function timeRange(text) {
    var token = "(?:[01]?\\d|2[0-3])(?::[0-5]\\d)?\\s*(?:a\\.?m\\.?|p\\.?m\\.?)?(?=\\s|[-–—]|to|$)";
    var match = new RegExp("(" + token + ")\\s*(?:-|–|—|to)\\s*(" + token + ")", "i").exec(text);
    if (!match) return null;

    function parseClock(value, inheritedMeridiem) {
      var clock = /(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?/i.exec(value);
      if (!clock) return "";
      var hour = Number(clock[1]);
      var minute = Number(clock[2] || 0);
      var meridiem = (clock[3] || inheritedMeridiem || "").toLowerCase().replace(/\./g, "");
      if (meridiem) {
        if (hour < 1 || hour > 12) return "";
        if (meridiem === "pm" && hour !== 12) hour += 12;
        if (meridiem === "am" && hour === 12) hour = 0;
      }
      return hour < 24 && minute < 60
        ? String(hour).padStart(2, "0") + ":" + String(minute).padStart(2, "0")
        : "";
    }

    var firstMeridiem = /\b([ap])\.?m\.?\b/i.exec(match[1]);
    var secondMeridiem = /\b([ap])\.?m\.?\b/i.exec(match[2]);
    var inherited = firstMeridiem ? firstMeridiem[1].toLowerCase() + "m" :
      (secondMeridiem ? secondMeridiem[1].toLowerCase() + "m" : "");
    var start = parseClock(match[1], inherited);
    var end = parseClock(match[2], secondMeridiem ? "" : inherited);
    if (!start || !end || end <= start) return null;
    return { start: start, end: end, text: match[0] };
  }

  function classDetails(text, day, range, index) {
    var remaining = text.replace(range.text, " ");
    remaining = remaining.split(/\s+/).filter(function (word) {
      return !dayFromWord(word);
    }).join(" ");
    var room = "";
    var roomMatch = /\b(?:room|rm|hall|venue)\s*[:#-]?\s*([a-z]?\s*\d+[a-z]?|[a-z]{1,10})\b/i.exec(remaining);
    if (roomMatch) {
      room = roomMatch[1].trim();
      remaining = remaining.replace(roomMatch[0], " ");
    }
    var code = "";
    var codePattern = /\b[A-Z]{1,6}[\s-]?\d{2,4}[A-Z]?\b/ig;
    var codeMatch;
    while ((codeMatch = codePattern.exec(remaining)) !== null) {
      if (!/^(ROOM|RM|HALL|BUILDING|VENUE)\b/i.test(codeMatch[0])) {
        code = codeMatch[0].replace(/\s+/g, " ").trim();
        break;
      }
    }
    if (code) remaining = remaining.replace(code, " ");
    var name = remaining.replace(/[|,;:()[\]{}]/g, " ").replace(/\s+/g, " ").trim();
    name = name.replace(/^(?:[-–—]\s*)+|(?:\s*[-–—])+$/g, "").trim();
    if (!name) name = code || "Class " + index;
    return {
      id: "import-" + index + "-" + Date.now(),
      code: code || "CLASS " + index,
      name: name,
      day: day,
      start: range.start,
      end: range.end,
      room: room || "Not listed"
    };
  }

  function parseListLayout(lines) {
    var found = [];
    var activeDay = "";
    lines.forEach(function (line) {
      var daysInLine = findDays(line);
      if (daysInLine.length === 1) activeDay = daysInLine[0];
      var range = timeRange(line);
      if (!range) return;
      var classDays = daysInLine.length === 1 ? daysInLine : (activeDay ? [activeDay] : []);
      classDays.forEach(function (day) {
        found.push(classDetails(line, day, range, found.length + 1));
      });
    });
    return found;
  }

  function normalizeCode(code) {
    return code.toUpperCase().replace(/\s+/g, "");
  }

  function extractModuleNames(text) {
    var modules = {};
    var pattern = /\b([A-Z]{1,6}\s?\d{3,4}[A-Z]?)\s*[-–—]\s*([^|]+?)\s*\|/gi;
    var match;
    while ((match = pattern.exec(text)) !== null) {
      modules[normalizeCode(match[1])] = match[2].replace(/\s+/g, " ").trim();
    }
    return modules;
  }

  function gridRowsToEntries(headerDays, rows, modules) {
    var entries = [];
    headerDays.forEach(function (column) {
      rows.forEach(function (row) {
        var cellText = row.cells[column.day];
        var match = /\b([A-Z]{1,6}\s?\d{3,4}[A-Z]?)\s*(?:\|\s*([^|*]+))?/i.exec(cellText || "");
        if (!match) return;
        var code = match[1].replace(/\s+/g, " ").trim().toUpperCase();
        var room = (match[2] || "").replace(/\s+/g, " ").trim().replace(/^\*+|\*+$/g, "");
        var previous = entries[entries.length - 1];
        if (previous && previous.day === column.day &&
            normalizeCode(previous.code) === normalizeCode(code) &&
            previous.room === room && previous.end === row.range.start) {
          previous.end = row.range.end;
          return;
        }
        entries.push({
          id: "import-" + entries.length + "-" + Date.now(),
          code: code,
          name: modules[normalizeCode(code)] || code,
          day: column.day,
          start: row.range.start,
          end: row.range.end,
          room: room || "Not listed"
        });
      });
    });
    return entries;
  }

  function parseGridLayout(data) {
    var words = data.words || [];
    var lines = data.lines || [];
    var header = null;
    var headerDays = [];
    lines.forEach(function (line) {
      if (!line.bbox) return;
      var lineWords = words.filter(function (word) {
        return word.bbox && word.bbox.y0 >= line.bbox.y0 - 2 && word.bbox.y1 <= line.bbox.y1 + 2;
      });
      var candidates = [];
      lineWords.forEach(function (word) {
        var day = dayFromWord(word.text);
        if (day && !candidates.some(function (item) { return item.day === day; })) {
          candidates.push({ day: day, center: (word.bbox.x0 + word.bbox.x1) / 2 });
        }
      });
      if (candidates.length > headerDays.length) {
        header = line;
        headerDays = candidates;
      }
    });
    if (!header || headerDays.length < 2) return [];
    headerDays.sort(function (a, b) { return a.center - b.center; });
    var rows = [];
    lines.forEach(function (line) {
      if (!line.bbox || line.bbox.y0 <= header.bbox.y1) return;
      var lineWords = words.filter(function (word) {
        return word.bbox && word.bbox.y0 >= line.bbox.y0 - 2 && word.bbox.y1 <= line.bbox.y1 + 2;
      });
      if (!lineWords.length) return;
      var lineText = lineWords.map(function (word) { return word.text; }).join(" ");
      var sharedRange = timeRange(lineText);
      if (!sharedRange) return;
      var cells = {};
      headerDays.forEach(function (column, index) {
        var left = index === 0 ? -Infinity : (headerDays[index - 1].center + column.center) / 2;
        var right = index === headerDays.length - 1 ? Infinity : (column.center + headerDays[index + 1].center) / 2;
        cells[column.day] = lineWords.filter(function (word) {
          var center = (word.bbox.x0 + word.bbox.x1) / 2;
          return center > left && center <= right && word.text !== "*";
        }).map(function (word) { return word.text; }).join(" ").trim();
      });
      rows.push({ range: sharedRange, cells: cells });
    });
    rows.sort(function (a, b) { return a.range.start.localeCompare(b.range.start); });
    var recognizedText = data.text || lines.map(function (line) { return line.text || ""; }).join(" ");
    return gridRowsToEntries(headerDays, rows, extractModuleNames(recognizedText));
  }

  function extractPdfLines(items) {
    var positioned = items.filter(function (item) {
      return item.str && item.str.trim() && item.transform && item.transform.length >= 6;
    }).map(function (item) {
      return {
        text: item.str.trim(),
        x: item.transform[4],
        y: item.transform[5],
        width: item.width || 0
      };
    }).sort(function (a, b) { return b.y - a.y || a.x - b.x; });

    var lines = [];
    positioned.forEach(function (item) {
      var line = lines.find(function (candidate) { return Math.abs(candidate.y - item.y) <= 3; });
      if (!line) {
        line = { y: item.y, items: [] };
        lines.push(line);
      }
      line.items.push(item);
    });
    lines.forEach(function (line) {
      line.items.sort(function (a, b) { return a.x - b.x; });
      line.text = line.items.map(function (item) { return item.text; }).join(" ");
    });
    return lines;
  }

  function parsePdfTimetable(pages) {
    var allText = pages.reduce(function (text, page) {
      return text + " " + page.items.map(function (item) { return item.str || ""; }).join(" ");
    }, "");
    var modules = extractModuleNames(allText);

    var entries = [];
    pages.forEach(function (page) {
      var lines = extractPdfLines(page.items);
      var header = null;
      var headerDays = [];
      lines.forEach(function (line) {
        var candidates = [];
        line.items.forEach(function (item) {
          var day = dayFromWord(item.text);
          if (day && !candidates.some(function (candidate) { return candidate.day === day; })) {
            candidates.push({ day: day, center: item.x + item.width / 2 });
          }
        });
        if (candidates.length > headerDays.length) {
          header = line;
          headerDays = candidates;
        }
      });
      if (!header || headerDays.length < 2) return;
      headerDays.sort(function (a, b) { return a.center - b.center; });

      var rows = [];
      lines.forEach(function (line) {
        if (line.y >= header.y) return;
        var range = timeRange(line.text);
        if (!range) return;
        var cells = {};
        headerDays.forEach(function (column, index) {
          var left = index === 0 ? -Infinity : (headerDays[index - 1].center + column.center) / 2;
          var right = index === headerDays.length - 1 ? Infinity : (column.center + headerDays[index + 1].center) / 2;
          cells[column.day] = line.items.filter(function (item) {
            if (timeRange(item.text)) return false;
            var center = item.x + item.width / 2;
            return center > left && center <= right && item.text !== "*";
          }).map(function (item) { return item.text; }).join(" ").trim();
        });
        rows.push({ range: range, cells: cells });
      });
      rows.sort(function (a, b) { return a.range.start.localeCompare(b.range.start); });

      entries = entries.concat(gridRowsToEntries(headerDays, rows, modules));
    });
    return entries;
  }

  function setImportStatus(message, isError) {
    var status = document.getElementById("import-status");
    status.textContent = message;
    status.classList.toggle("error", Boolean(isError));
  }

  function renderImportReview(entries) {
    var root = document.getElementById("import-review");
    var items = document.getElementById("import-items");
    if (!entries.length) {
      root.hidden = true;
      setImportStatus("I couldn’t find classes with readable days and times. Try a clearer picture or PDF, or add classes manually.", true);
      return;
    }
    items.innerHTML = entries.map(function (item, index) {
      return '<div class="import-item">' +
        '<div><label for="import-code-' + index + '">Course code</label><input id="import-code-' + index + '" data-field="code" value="' + escapeHtml(item.code) + '" maxlength="20"></div>' +
        '<div class="field-wide"><label for="import-name-' + index + '">Class name</label><input id="import-name-' + index + '" data-field="name" value="' + escapeHtml(item.name) + '" maxlength="60"></div>' +
        '<div><label for="import-day-' + index + '">Day</label><select id="import-day-' + index + '" data-field="day">' +
        days.map(function (day) { return '<option value="' + day + '"' + (day === item.day ? " selected" : "") + '>' + day + '</option>'; }).join("") + '</select></div>' +
        '<div><label for="import-start-' + index + '">Start</label><input id="import-start-' + index + '" data-field="start" type="time" value="' + escapeHtml(item.start) + '"></div>' +
        '<div><label for="import-end-' + index + '">End</label><input id="import-end-' + index + '" data-field="end" type="time" value="' + escapeHtml(item.end) + '"></div>' +
        '<div><label for="import-room-' + index + '">Room</label><input id="import-room-' + index + '" data-field="room" value="' + escapeHtml(item.room) + '" maxlength="40"></div>' +
        '<button class="remove-import" type="button">Remove this class</button></div>';
    }).join("");
    root.hidden = false;
    setImportStatus("I found " + entries.length + " possible class" + (entries.length === 1 ? "" : "es") + ". Check the details before adding them.");
  }

  function loadOcrLibrary() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    return new Promise(function (resolve, reject) {
      var script = document.createElement("script");
      script.src = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
      script.async = true;
      script.onload = function () {
        if (window.Tesseract) resolve(window.Tesseract);
        else reject(new Error("OCR library did not initialize."));
      };
      script.onerror = function () { reject(new Error("Could not download the OCR library.")); };
      document.head.appendChild(script);
    });
  }

  function loadPdfLibrary() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    return new Promise(function (resolve, reject) {
      var script = document.createElement("script");
      script.src = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js";
      script.async = true;
      script.onload = function () {
        if (!window.pdfjsLib) {
          reject(new Error("PDF reader did not initialize."));
          return;
        }
        window.pdfjsLib.GlobalWorkerOptions.workerSrc =
          "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js";
        resolve(window.pdfjsLib);
      };
      script.onerror = function () { reject(new Error("Could not download the PDF reader.")); };
      document.head.appendChild(script);
    });
  }

  async function readPdf(file) {
    var pdfjs = await loadPdfLibrary();
    var documentTask = pdfjs.getDocument({ data: await file.arrayBuffer() });
    var pdf = await documentTask.promise;
    try {
      if (pdf.numPages > 20) throw new Error("Please upload a timetable PDF with 20 pages or fewer.");
      var pages = [];
      for (var pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
        setImportStatus("Reading PDF text: page " + pageNumber + " of " + pdf.numPages + "…");
        var page = await pdf.getPage(pageNumber);
        var content = await page.getTextContent();
        pages.push({ items: content.items });
      }
      return { pdf: pdf, pages: pages, entries: parsePdfTimetable(pages) };
    } catch (error) {
      await pdf.destroy();
      throw error;
    }
  }

  async function readScannedPdf(pdf, tesseract) {
    var worker = await tesseract.createWorker("eng", 1, {
      logger: function (message) {
        if (message.status === "recognizing text") {
          setImportStatus("Reading scanned PDF: " + Math.round((message.progress || 0) * 100) + "%");
        }
      }
    });
    try {
      var entries = [];
      for (var pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
        setImportStatus("Scanning PDF page " + pageNumber + " of " + pdf.numPages + "…");
        var page = await pdf.getPage(pageNumber);
        var viewport = page.getViewport({ scale: 1 });
        var scale = Math.min(2, 1800 / viewport.width);
        var scaled = page.getViewport({ scale: scale });
        var canvas = document.createElement("canvas");
        canvas.width = Math.ceil(scaled.width);
        canvas.height = Math.ceil(scaled.height);
        var context = canvas.getContext("2d");
        if (!context) throw new Error("Could not prepare PDF page for text recognition.");
        await page.render({ canvasContext: context, viewport: scaled }).promise;
        var result = await worker.recognize(canvas);
        var pageEntries = parseGridLayout(result.data || {});
        if (!pageEntries.length) {
          pageEntries = parseListLayout((result.data.lines || []).map(function (line) {
            return line.text || "";
          }).filter(Boolean));
        }
        pageEntries.forEach(function (entry) {
          var duplicate = entries.some(function (existing) {
            return existing.day === entry.day && normalizeCode(existing.code) === normalizeCode(entry.code) &&
              existing.start === entry.start && existing.end === entry.end && existing.room === entry.room;
          });
          if (!duplicate) entries.push(entry);
        });
        canvas.width = 0;
        canvas.height = 0;
      }
      return entries;
    } finally {
      await worker.terminate();
    }
  }

  document.getElementById("timetable-image").addEventListener("change", function (event) {
    var file = event.target.files && event.target.files[0];
    var button = document.getElementById("analyze-image");
    document.getElementById("import-review").hidden = true;
    document.getElementById("pdf-preview").hidden = true;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = "";
    if (!file) {
      button.disabled = true;
      document.getElementById("image-preview-wrap").hidden = true;
      return;
    }
    var isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
    var isImage = file.type.indexOf("image/") === 0;
    if ((!isPdf && !isImage) || file.size > 15 * 1024 * 1024) {
      event.target.value = "";
      button.disabled = true;
      document.getElementById("image-preview-wrap").hidden = true;
      setImportStatus("Choose a picture or PDF smaller than 15 MB.", true);
      return;
    }
    if (isPdf) {
      document.getElementById("image-preview-wrap").hidden = true;
      document.getElementById("pdf-preview").textContent = "PDF selected: " + file.name + " (up to 20 pages)";
      document.getElementById("pdf-preview").hidden = false;
    } else {
      previewUrl = URL.createObjectURL(file);
      document.getElementById("image-preview").src = previewUrl;
      document.getElementById("image-preview-wrap").hidden = false;
    }
    button.disabled = false;
    setImportStatus((isPdf ? "PDF" : "Picture") + " ready. Select “Read timetable” to scan it.");
  });

  document.getElementById("analyze-image").addEventListener("click", async function () {
    var file = document.getElementById("timetable-image").files[0];
    if (!file) return;
    var button = document.getElementById("analyze-image");
    var isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
    var pdf = null;
    button.disabled = true;
    document.getElementById("import-review").hidden = true;
    try {
      var entries;
      if (isPdf) {
        setImportStatus("Opening the PDF. This may take a moment…");
        var result = await readPdf(file);
        pdf = result.pdf;
        entries = result.entries;
        if (!entries.length) {
          setImportStatus("No selectable timetable text found. Scanning the PDF as an image…");
          entries = await readScannedPdf(pdf, await loadOcrLibrary());
        }
      } else {
        setImportStatus("Loading the OCR engine. This may take a moment…");
        var tesseract = await loadOcrLibrary();
        var worker = await tesseract.createWorker("eng", 1, {
          logger: function (message) {
            if (message.status === "recognizing text") {
              setImportStatus("Reading timetable: " + Math.round((message.progress || 0) * 100) + "%");
            } else if (message.status) {
              setImportStatus("Preparing OCR: " + message.status + "…");
            }
          }
        });
        try {
          var imageResult = await worker.recognize(file);
          var data = imageResult.data || {};
          var gridEntries = parseGridLayout(data);
          entries = gridEntries.length ? gridEntries : parseListLayout(
            (data.lines || []).map(function (line) { return line.text || ""; }).filter(Boolean)
          );
        } finally {
          await worker.terminate();
        }
      }
      renderImportReview(entries);
    } catch (error) {
      console.error("Could not read the timetable file.", error);
      setImportStatus(error.message && error.message.indexOf("20 pages or fewer") !== -1
        ? error.message
        : "Couldn’t read this file. Check your internet connection and try a clearer picture or PDF.", true);
    } finally {
      if (pdf) {
        try { await pdf.destroy(); }
        catch (error) { console.warn("Could not close the PDF reader cleanly.", error); }
      }
      button.disabled = false;
    }
  });

  document.getElementById("sms-phone-form").addEventListener("submit", async function (event) {
    event.preventDefault();
    var button = document.getElementById("sms-request-code");
    var phone = document.getElementById("sms-phone").value.trim();
    button.disabled = true;
    try {
      setSmsStatus("Requesting a verification code…");
      var response = await fetch("/api/sms/request", smsRequestOptions("POST", { phone: phone }));
      var result = await readApiResponse(response);
      verificationRequestId = result.requestId;
      document.getElementById("sms-code-form").hidden = false;
      document.getElementById("sms-code").focus();
      setSmsStatus("Code sent. Enter it within 10 minutes. Your provider may charge for SMS.");
    } catch (error) {
      setSmsStatus(error.message + " Start the ClassTime server and check its SMS setup.", true);
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById("sms-code-form").addEventListener("submit", async function (event) {
    event.preventDefault();
    if (!verificationRequestId) {
      setSmsStatus("Request a new verification code first.", true);
      return;
    }
    var button = document.getElementById("sms-verify-code");
    button.disabled = true;
    try {
      var response = await fetch("/api/sms/verify", smsRequestOptions("POST", {
        requestId: verificationRequestId,
        code: document.getElementById("sms-code").value.trim()
      }));
      var profile = await readApiResponse(response);
      smsToken = profile.token;
      localStorage.setItem(SMS_TOKEN_KEY, smsToken);
      verificationRequestId = "";
      renderSmsStatus(profile);
      await syncScheduleWithServer();
      setSmsStatus("Your number is verified. SMS reminders are enabled 30 minutes before class.");
    } catch (error) {
      setSmsStatus(error.message, true);
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById("sms-toggle").addEventListener("click", async function () {
    var button = document.getElementById("sms-toggle");
    button.disabled = true;
    try {
      var response = await fetch("/api/sms/toggle", smsRequestOptions("PUT", { enabled: !smsEnabled }));
      var result = await readApiResponse(response);
      smsEnabled = result.enabled;
      button.textContent = smsEnabled ? "Turn off SMS reminders" : "Turn on SMS reminders";
      button.setAttribute("aria-pressed", String(smsEnabled));
      setSmsStatus(smsEnabled ? "SMS reminders are enabled." : "SMS reminders are paused.");
    } catch (error) {
      setSmsStatus(error.message, true);
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById("import-items").addEventListener("click", function (event) {
    if (event.target.classList.contains("remove-import")) event.target.closest(".import-item").remove();
  });

  document.getElementById("confirm-import").addEventListener("click", function () {
    var rows = Array.prototype.slice.call(document.querySelectorAll(".import-item"));
    if (!rows.length) {
      setImportStatus("There are no classes selected to add.", true);
      return;
    }
    var entries = rows.map(function (row) {
      var entry = {};
      row.querySelectorAll("[data-field]").forEach(function (field) { entry[field.dataset.field] = field.value.trim(); });
      return entry;
    });
    var invalid = entries.find(function (item) {
      return !item.code || !item.name || !item.day || !item.start || !item.end || item.end <= item.start;
    });
    if (invalid) {
      setImportStatus("Check each class: course, day, and valid start/end times are required.", true);
      return;
    }
    entries.forEach(function (item) {
      classes.push({
        id: String(Date.now()) + Math.random().toString(16).slice(2),
        code: item.code, name: item.name, day: item.day, start: item.start,
        end: item.end, room: item.room || "Not listed"
      });
    });
    saveClasses();
    document.getElementById("filter-day").value = "All";
    renderSchedule();
    renderNextClass();
    document.getElementById("import-review").hidden = true;
    setImportStatus(entries.length + " class" + (entries.length === 1 ? "" : "es") + " added to your schedule.");
  });

  document.getElementById("timetable-form").addEventListener("submit", function (event) {
    event.preventDefault();
    var start = document.getElementById("startTime").value;
    var end = document.getElementById("endTime").value;
    var code = document.getElementById("courseCode").value.trim();
    var name = document.getElementById("courseName").value.trim();
    var room = document.getElementById("venue").value.trim();
    var error = document.getElementById("form-error");
    if (!code || !name || !room || !start || !end) {
      error.textContent = "Please complete all fields.";
      return;
    }
    if (end <= start) {
      error.textContent = "End time must be later than start time.";
      return;
    }
    var editId = document.getElementById("edit-id").value;
    var record = {
      id: editId || String(Date.now()) + Math.random().toString(16).slice(2),
      code: code, name: name, day: document.getElementById("day").value,
      start: start, end: end, room: room
    };
    if (editId) classes = classes.map(function (item) { return item.id === editId ? record : item; });
    else classes.push(record);
    saveClasses();
    resetForm();
    renderSchedule();
    renderNextClass();
  });

  document.getElementById("cancel-btn").addEventListener("click", resetForm);
  document.getElementById("filter-day").addEventListener("change", renderSchedule);
  document.getElementById("schedule-body").addEventListener("click", function (event) {
    var editId = event.target.getAttribute("data-edit");
    var deleteId = event.target.getAttribute("data-delete");
    if (editId) {
      var item = classes.find(function (entry) { return entry.id === editId; });
      if (!item) return;
      document.getElementById("edit-id").value = item.id;
      document.getElementById("courseCode").value = item.code;
      document.getElementById("courseName").value = item.name;
      document.getElementById("day").value = item.day;
      document.getElementById("startTime").value = item.start;
      document.getElementById("endTime").value = item.end;
      document.getElementById("venue").value = item.room;
      document.getElementById("form-title").textContent = "Edit Class";
      document.getElementById("submit-btn").textContent = "Update Class";
      document.getElementById("cancel-btn").style.display = "inline-block";
      document.getElementById("form-error").textContent = "";
      document.getElementById("courseCode").focus();
    } else if (deleteId) {
      classes = classes.filter(function (entry) { return entry.id !== deleteId; });
      saveClasses();
      renderSchedule();
      renderNextClass();
    }
  });

  document.getElementById("reminder-toggle").addEventListener("click", function () {
    if (remindersOn) {
      remindersOn = false;
      localStorage.setItem(REMINDER_KEY, "false");
      updateReminderButton();
      document.getElementById("reminder-help").textContent = "Reminders are off. Turn them back on any time.";
      return;
    }
    if (!("Notification" in window)) {
      remindersOn = true;
      localStorage.setItem(REMINDER_KEY, "true");
      updateReminderButton();
      document.getElementById("reminder-help").textContent = "Browser notifications are unavailable; keep this page open for on-page reminders.";
      return;
    }
    Notification.requestPermission().then(function (permission) {
      remindersOn = true;
      localStorage.setItem(REMINDER_KEY, "true");
      updateReminderButton();
      if (permission === "granted") {
        document.getElementById("reminder-help").textContent = "Notifications are enabled. Keep this page open for class reminders.";
      } else {
        document.getElementById("reminder-help").textContent = "Browser notifications were blocked; keep this page open for on-page reminders.";
      }
    }).catch(function (error) {
      console.error("Could not request notification permission.", error);
      document.getElementById("reminder-help").textContent = "Could not enable browser notifications. Check your browser settings and try again.";
    });
  });

  function checkReminders() {
    if (!remindersOn) { lastCheck = Date.now(); return; }
    var now = new Date();
    var today = days[now.getDay()];
    var last = new Date(lastCheck);
    classes.forEach(function (item) {
      var dueAt = new Date(now);
      var startParts = item.start.split(":");
      dueAt.setHours(Number(startParts[0]), Number(startParts[1]), 0, 0);
      var delay = now.getTime() - dueAt.getTime();
      var due = item.day === today && delay >= 0 && delay <= 5 * 60 * 1000 && dueAt > last;
      var key = now.toISOString().slice(0, 10) + ":" + item.id;
      if (!due || notified.indexOf(key) !== -1) return;
      notified.push(key);
      var message = "It’s time to go to " + item.name + " (" + item.room + ").";
      if ("Notification" in window && Notification.permission === "granted") {
        new Notification("ClassTime: " + item.code, { body: message, tag: key });
      } else {
        showReminder("Time to go to class!", message);
      }
    });
    notified = notified.slice(-100);
    localStorage.setItem("classtime.notified.v1", JSON.stringify(notified));
    lastCheck = Date.now();
  }

  document.getElementById("cancel-btn").style.display = "none";
  updateReminderButton();
  renderSchedule();
  renderNextClass();
  loadSmsProfile();
  setInterval(function () { renderNextClass(); checkReminders(); }, 10000);
}());