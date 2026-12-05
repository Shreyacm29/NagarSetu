document.querySelectorAll('[data-logout]').forEach(link=>link.addEventListener('click',()=>NagarAPI.clearSession()));
