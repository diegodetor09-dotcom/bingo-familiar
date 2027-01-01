document.getElementById('enter').addEventListener('submit', (e) => {
  e.preventDefault();
  location.href = `/j/${document.getElementById('code').value.toUpperCase()}`;
});
