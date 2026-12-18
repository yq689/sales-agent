(function () {
  "use strict";

  var year = document.getElementById("year");
  if (year !== null) {
    year.textContent = String(new Date().getFullYear());
  }

  var toggle = document.querySelector(".nav-toggle");
  var nav = document.getElementById("site-nav");
  if (toggle !== null && nav !== null) {
    toggle.addEventListener("click", function () {
      var open = toggle.getAttribute("aria-expanded") === "true";
      toggle.setAttribute("aria-expanded", String(!open));
      toggle.setAttribute("aria-label", open ? "展开导航菜单" : "收起导航菜单");
      nav.classList.toggle("is-open", !open);
    });
    nav.addEventListener("click", function (event) {
      if (event.target.closest("a") !== null) {
        toggle.setAttribute("aria-expanded", "false");
        toggle.setAttribute("aria-label", "展开导航菜单");
        nav.classList.remove("is-open");
      }
    });
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && toggle.getAttribute("aria-expanded") === "true") {
        toggle.setAttribute("aria-expanded", "false");
        toggle.setAttribute("aria-label", "展开导航菜单");
        nav.classList.remove("is-open");
        toggle.focus();
      }
    });
  }

  var page = document.body.getAttribute("data-page");
  var navLinks = document.querySelectorAll("[data-nav]");
  Array.prototype.forEach.call(navLinks, function (link) {
    if (link.getAttribute("data-nav") === page) {
      link.setAttribute("aria-current", "page");
    }
  });

  var form = document.getElementById("contact-form");
  var status = document.getElementById("form-status");
  if (form !== null && status !== null) {
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      var fields = form.querySelectorAll("[required]");
      var firstInvalid = null;
      Array.prototype.forEach.call(fields, function (field) {
        var valid = field.type === "checkbox" ? field.checked : field.checkValidity();
        field.setAttribute("aria-invalid", String(!valid));
        if (!valid && firstInvalid === null) { firstInvalid = field; }
      });
      if (firstInvalid !== null) {
        status.textContent = "请检查标红的必填项后再提交。";
        status.setAttribute("data-state", "error");
        firstInvalid.focus();
        return;
      }
      status.textContent = "校验通过。演示站点暂未连接收件服务，请接入后端后正式启用。";
      status.setAttribute("data-state", "ok");
    });
    form.addEventListener("input", function (event) {
      var field = event.target;
      if (field.hasAttribute("required") && field.getAttribute("aria-invalid") === "true") {
        var valid = field.type === "checkbox" ? field.checked : field.checkValidity();
        if (valid) { field.removeAttribute("aria-invalid"); }
      }
    });
  }
})();
