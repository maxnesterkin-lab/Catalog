'use strict';
const form = document.getElementById('login-form');
form.addEventListener('submit',async event => {
  event.preventDefault();
  const submit = form.querySelector('button');
  const error = document.getElementById('error');
  submit.disabled = true;
  error.hidden = true;
  try {
    const response = await fetch('/api/catalog/v1/login',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({login:form.querySelector('#login-name').value,password:form.querySelector('#login-password').value})});
    if (!response.ok) {
      const details = await response.json().catch(()=>({}));
      const wait = details.retryAt ? ' Через ' + Math.max(1,Math.ceil((details.retryAt-details.serverTime)/1000)) + ' с.' : '';
      throw Error((details.error || 'Не удалось войти в каталог.') + wait);
    }
    form.reset();
    location.replace('/preview/');
  } catch (e) {
    error.textContent = e.message;
    error.hidden = false;
  } finally { submit.disabled = false; }
});
