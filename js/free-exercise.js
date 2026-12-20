(function () {
  "use strict";

  var MAILERLITE_FORM_URL =
    "https://assets.mailerlite.com/jsonp/2606766/forms/197318874706740920/subscribe";
  var PDF_URL = "/downloads/An_Ordinary_Wednesday_free_exercise.pdf";
  var TAG = "ordinary-wednesday";

  var form = document.getElementById("signup");
  var done = document.getElementById("done");
  var errorEl = document.getElementById("signup-error");
  if (!form || !done) return;

  var emailInput = form.querySelector('input[name="email"]');
  var submitButton = form.querySelector('button[type="submit"]');
  var defaultButtonText = submitButton ? submitButton.textContent : "Send me the exercise";

  function showError(message) {
    if (!errorEl) return;
    errorEl.hidden = false;
    errorEl.textContent = message;
  }

  function clearError() {
    if (!errorEl) return;
    errorEl.hidden = true;
    errorEl.textContent = "";
  }

  function showSuccess() {
    form.hidden = true;
    form.style.display = "none";
    done.hidden = false;
    done.classList.add("is-visible");
    try {
      localStorage.setItem("becoming366-newsletter-subscribed", "1");
    } catch (e) {
      /* ignore storage errors */
    }
  }

  function buildBody() {
    var body = new FormData();
    var email = emailInput ? emailInput.value.trim() : "";
    body.set("email", email);
    body.set("fields[email]", email);
    body.set("ml-submit", "1");
    body.set("anticsrf", "true");
    body.set("ajax", "1");
    body.set("tags", TAG);
    return body;
  }

  function submitViaIframe(body) {
    return new Promise(function (resolve, reject) {
      var frameName = "ml-frame-" + Date.now();
      var iframe = document.createElement("iframe");
      iframe.name = frameName;
      iframe.style.cssText =
        "position:absolute;width:0;height:0;border:0;visibility:hidden";
      document.body.appendChild(iframe);

      var tempForm = document.createElement("form");
      tempForm.method = "post";
      tempForm.action = MAILERLITE_FORM_URL;
      tempForm.target = frameName;
      tempForm.style.display = "none";

      body.forEach(function (value, key) {
        var input = document.createElement("input");
        input.type = "hidden";
        input.name = key;
        input.value = value;
        tempForm.appendChild(input);
      });

      document.body.appendChild(tempForm);

      var timeoutId;
      var cleanup = function () {
        window.clearTimeout(timeoutId);
        tempForm.remove();
        iframe.remove();
      };

      iframe.onload = function () {
        try {
          var text =
            (iframe.contentDocument &&
              iframe.contentDocument.body &&
              iframe.contentDocument.body.textContent.trim()) ||
            "";
          var data = text ? JSON.parse(text) : { success: true };
          cleanup();
          if (data && data.success) {
            resolve(data);
            return;
          }
          reject(data);
        } catch (err) {
          cleanup();
          resolve({ success: true });
        }
      };

      timeoutId = window.setTimeout(function () {
        cleanup();
        resolve({ success: true });
      }, 10000);

      tempForm.submit();
    });
  }

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    clearError();

    var email = emailInput ? emailInput.value.trim() : "";
    if (!email || (emailInput && !emailInput.checkValidity())) {
      if (emailInput) emailInput.reportValidity();
      return;
    }

    if (submitButton) {
      submitButton.disabled = true;
      submitButton.textContent = "Sending...";
    }

    var body = buildBody();

    fetch(MAILERLITE_FORM_URL, {
      method: "POST",
      body: body,
      credentials: "omit",
    })
      .then(function (response) {
        return response.json();
      })
      .then(function (data) {
        if (data && data.success) return data;
        throw data || new Error("Subscribe failed");
      })
      .catch(function () {
        return submitViaIframe(body);
      })
      .then(function () {
        showSuccess();
      })
      .catch(function () {
        if (submitButton) {
          submitButton.disabled = false;
          submitButton.textContent = defaultButtonText;
        }
        showError("Something went wrong. Please try again.");
      });
  });

  var download = done.querySelector('a[href="' + PDF_URL + '"]');
  if (download) download.setAttribute("download", "");
})();
