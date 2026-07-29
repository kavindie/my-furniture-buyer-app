// Attach this to any route that should only be visible to a logged-in
// customer. If nobody is logged in, send them to the login page instead.
module.exports = function requireLogin(req, res, next) {
  if (!req.session.customer) {
    return res.redirect('/login');
  }
  next();
};
