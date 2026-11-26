-- Catálogos iniciales. Las cuentas se crean desde db-init con contraseña suministrada.
INSERT IGNORE INTO regiones VALUES
 ('mx','Norteamérica – Centro','America/Mexico_City'), ('us','Norteamérica – Sur','America/Chicago'),
 ('eu','Europa','Europe/Madrid'), ('sa','Sudamérica','America/Argentina/Buenos_Aires'),
 ('ap','Asia-Pacífico','Asia/Tokyo');
INSERT IGNORE INTO servidores (id,host,region,capacidad,estado,respaldo) VALUES
 ('srv-mx-qro-01','localhost:3000','mx',100,'ACTIVO',NULL),
 ('srv-us-dal-01','localhost:3001','us',100,'ACTIVO','srv-mx-qro-01'),
 ('srv-eu-mad-02','localhost:3002','eu',100,'ACTIVO','srv-mx-qro-01'),
 ('srv-sa-bue-01','localhost:3003','sa',100,'ACTIVO','srv-mx-qro-01'),
 ('srv-ap-tyo-01','localhost:3004','ap',100,'ACTIVO','srv-mx-qro-01');
INSERT IGNORE INTO roles VALUES
 ('visitante','Visitante',0), ('estudiante','Estudiante',0), ('investigador','Investigador',1),
 ('guia','Guía de turista',1);
INSERT IGNORE INTO permisos VALUES
 ('mover','Moverse por zonas públicas'),('chat','Enviar mensajes al chat'),
 ('restringida','Entrar a zonas restringidas'),('guiar','Mover al grupo y habilitar zonas'),
 ('calificar','Calificar al guía'),('moderar','Silenciar participantes');
INSERT IGNORE INTO rol_permiso (rol, permiso)
 SELECT r.id, p.id FROM roles r CROSS JOIN permisos p
 WHERE p.id IN ('mover','chat','calificar') OR (r.nivelAccesoMax=1 AND p.id='restringida')
 OR (r.id='guia' AND p.id IN ('guiar','moderar'));
INSERT IGNORE INTO zonas (id,nombre,descripcion,nivelAcceso,capacidad,x,y) VALUES
 ('ZN-PEL','Gran Juego de Pelota','La cancha ceremonial del sitio.','PUBLICA',40,108,82),
 ('ZN-CAS','El Castillo (Kukulkán)','Pirámide central, dedicada a Kukulkán.','PUBLICA',40,232,131),
 ('ZN-GUE','Templo de los Guerreros','Conjunto ceremonial con columnas talladas.','PUBLICA',40,370,211),
 ('ZN-MIL','Grupo de las Mil Columnas','Conjunto de columnas al oriente de la plaza.','PUBLICA',40,342,245),
 ('ZN-CEN','Cenote Sagrado','Cenote de importancia ritual.','RESTRINGIDA',15,398,73),
 ('ZN-CAR','El Caracol','Edificio conocido como el Observatorio.','RESTRINGIDA',15,137,241),
 ('ZN-OSA','Osario','Espacio en mantenimiento.','CERRADA',10,225,266);
