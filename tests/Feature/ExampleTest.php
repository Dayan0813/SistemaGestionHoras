<?php

// La raíz está detrás del middleware `auth` (routes/web.php:109), así que una
// visita anónima redirige al login. El test original venía de la plantilla de
// Laravel y esperaba 200, que sólo valdría para una app pública.
test('la raiz redirige al login cuando no hay sesion', function () {
    $response = $this->get('/');

    $response->assertRedirect(route('login'));
});
